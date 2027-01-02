import type { AccountRemovalService } from '@shared-server/rallar-system/account-removal/account-removal-service.ts';
import type { Hono } from 'hono';
import { randomBytes } from 'node:crypto';

import { PSqlAppDataRepository } from '@shared-server/app-data/postgres/p-sql-app-data-repository.ts';
import { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import type { RallarServerApplication } from '@shared-server/rallar-server/rallar-server-application.ts';
import { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import { PSqlCrdtLogRepository } from '@shared-server/rallar-system/crdt/persistence/psql-crdt-log-repository.ts';
import { installScheduledSeatAlerts } from '@shared-server/rallar-system/group-state/schedule/seat-alerts/deliver-scheduled-seat-alert.ts';
import { GroupSessionSeriesService } from '@shared-server/rallar-system/group-state/schedule/series/group-session-series-service.ts';
import { MatchmakingRepository } from '@shared-server/rallar-system/matchmaking/matchmaking-repository.ts';
import { NearbyAdmissionService } from '@shared-server/rallar-system/nearby/nearby-admission-service.ts';
import { NearbyService } from '@shared-server/rallar-system/nearby/nearby-service.ts';
import type { RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import { PartyRepository } from '@shared-server/rallar-system/parties/persistence/party-repository.ts';
import { EventWebPush } from '@shared-server/rallar-system/room-events/event-web-push.ts';
import { EventRoomAccessEffects } from '@shared-server/rallar-system/room-events/group-access/event-room-access-effects.ts';
import { EventInvitationService } from '@shared-server/rallar-system/room-events/invitations/event-invitation-service.ts';
import { RoomEventRepository } from '@shared-server/rallar-system/room-events/room-event-repository.ts';
import { TemporaryEventService } from '@shared-server/rallar-system/room-events/temporary-event-service.ts';
import { RoomMoveListRepository } from '@shared-server/rallar-system/room-move-lists/room-move-list-repository.ts';
import { RoomMoveListService } from '@shared-server/rallar-system/room-move-lists/room-move-list-service.ts';
import { installRoomTurnAlerts } from '@shared-server/rallar-system/room-move-lists/turn-alerts/deliver-room-turn-alert.ts';
import { RoomTurnAlertRepository } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-repository.ts';
import { RoomTurnAlertService } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-service.ts';
import { RoomViewingRepository } from '@shared-server/rallar-system/room-viewing/room-viewing-repository.ts';
import { RoomViewingService } from '@shared-server/rallar-system/room-viewing/room-viewing-service.ts';
import { createServerPublishRoomAudienceReader } from '@shared-server/rallar-system/websocket/read-server-publish-room-audience.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import type { RallarServerWsRouterOptions } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { defaultRepositoryManager } from '@shared/cache/defaultRepositoryManager.ts';
import { drawForDeal } from '@shared/random/draw-for-deal.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { resolveExposedGarbageCollector } from '@shared/runtime-health/resolve-exposed-garbage-collector.ts';

import { createApiV1AccountRemoval } from '../admin-operations/create-api-v1-account-removal.ts';
import type { ApiV1Configuration } from '../configuration/api-v1-configuration.ts';
import { toApiV1PublicConfiguration } from '../configuration/to-api-v1-public-configuration.ts';
import { createCrdtAdminMutations, type CrdtAdminMutations } from '../crdt/create-crdt-admin-mutations.ts';
import type { ApiV1DatabaseLifecycle } from '../db/api-v1-database-lifecycle.ts';
import { API_V1_QUEUE_BOX_KEY_CHANNEL } from '../db/api-v1-queue-pubsub-bridge.ts';
import { createLocalQueuePubSubBus } from '../db/local-queue-pubsub-bridge.ts';
import type { MatchmakingRouteDependencies } from '../matchmaking/register-matchmaking-routes.ts';
import { createApiV1MiddlewareResilience } from '../middleware-resilience.ts';
import type { PartyRouteDependencies } from '../parties/register-party-routes.ts';
import { readApiReplicaLinkSettings } from '../runtime/read-api-replica-link-settings.ts';
import {
    myPublisherId,
    myRtcTopologyStreamId,
    myServerId
} from '../runtime/runtime-identity.ts';
import { createRuntimeStateExpiryLifecycle } from '../services/runtime-state-expiry-startup.ts';
import { startEventLoopLagTiming } from '../services/start-event-loop-lag-timing.ts';
import { startHeapSampleTiming } from '../services/start-heap-sample-timing.ts';
import {
    createApiTimingSink,
    toApiAppInboxServiceOptions,
    toTimingOnSink
} from '../services/timing-service.ts';
import { createApiV1RoomWsAuthorizer } from '../services/ws-topic-room-authorizer.ts';
import type { TournamentRouteDependencies } from '../tournaments/register-tournament-routes.ts';
import {
    createApiV1BackgroundTaskLifecycle,
    type ApiV1BackgroundTaskLifecycle
} from './api-v1-background-task-lifecycle.ts';
import type { ApiV1Runtime } from './api-v1-runtime.ts';
import {
    createApiV1AdminServices,
    readApiV1WebSocketStatus,
    type ApiV1AdminServices,
    type CreateApiV1AdminServicesInput
} from './create-api-v1-admin-services.ts';
import { createApiV1FriendsServices, type ApiV1FriendsServices } from './create-api-v1-friends-services.ts';
import { createApiV1MatchmakingServices } from './create-api-v1-matchmaking-services.ts';
import { createApiV1PartyServices } from './create-api-v1-party-services.ts';
import { createApiV1RouteInstallers, type CreateApiV1RouteInstallersInput } from './create-api-v1-route-installers.ts';
import { createApiV1Runtime, type CreateApiV1RuntimeInput } from './create-api-v1-runtime.ts';
import { createApiV1SystemInstallers } from './create-api-v1-system-installers.ts';
import { createApiV1TournamentServices } from './create-api-v1-tournament-services.ts';
import { createApiV1WsLivePublication } from './create-api-v1-ws-live-publication.ts';
import { createApiV1WsReceiptObserver } from './create-api-v1-ws-receipt-observer.ts';
import { createRallarServer } from './create-rallar-server.ts';

export interface CreateDefaultRallarServerInput {
    readonly configuration: ApiV1Configuration;
    readonly databaseLifecycle: ApiV1DatabaseLifecycle;
    /** Overrides of the router options; the granted topic set and the fast delivery are the composition's own. */
    readonly ws?: Omit<RallarServerWsRouterOptions, 'grantedTopics' | 'fastMessages'>;
}

export async function createDefaultRallarServer(
    input: CreateDefaultRallarServerInput
): Promise<RallarServerApplication<ApiV1Runtime, Hono>> {
    const backgroundTasks = createApiV1BackgroundTaskLifecycle({
        runtimeStateExpiry: createRuntimeStateExpiryLifecycle()
    });
    backgroundTasks.register(input.databaseLifecycle.close);
    try {
        return constructDefaultRallarServer(input, backgroundTasks);
    }
    catch (constructionError) {
        try {
            await backgroundTasks.stop();
        }
        catch (shutdownError) {
            throw new AggregateError(
                [constructionError, shutdownError],
                'API-v1 server construction and cleanup failed'
            );
        }
        throw constructionError;
    }
}

function constructDefaultRallarServer(
    input: CreateDefaultRallarServerInput,
    backgroundTasks: ApiV1BackgroundTaskLifecycle
): RallarServerApplication<ApiV1Runtime, Hono> {
    const configuration = input.configuration;
    const database = input.databaseLifecycle.database;
    const nowEpochMs = Date.now;
    const timing = startConfiguredApiTiming(configuration.observability, backgroundTasks);
    const grantedTopics = new WsGrantedTopicSet();
    const runtime = createConfiguredApiV1Runtime({ input, backgroundTasks, nowEpochMs, timing, grantedTopics });
    const crdtLogRepository = new PSqlCrdtLogRepository(database, {
        policies: configuration.crdt.documentTypePolicies
    });
    const wsOptions = createDefaultRallarServerWsOptions({ input, runtime, nowEpochMs, grantedTopics });
    const systemInstallers = createDefaultApiV1SystemInstallers({
        input,
        runtime,
        nowEpochMs,
        timing,
        crdtLogRepository,
        wsOptions
    });
    const appDataRepository = new PSqlAppDataRepository(database);
    const routeInstallers = createDefaultApiV1RestServices({
        input,
        runtime,
        nowEpochMs,
        timing,
        crdtLogRepository,
        courtData: new RoomOwnedAppData(appDataRepository, configuration.group.roomOwnedAppDataBindings)
    });
    return createRallarServer({
        runtime,
        repositories: defaultRepositoryManager,
        appDataRepository,
        nowEpochMs,
        ws: wsOptions,
        systemInstallers,
        routeInstallers
    });
}

interface DefaultApiV1SystemInstallersInput {
    readonly input: CreateDefaultRallarServerInput;
    readonly runtime: ApiV1Runtime;
    readonly nowEpochMs: () => number;
    readonly timing: RallarTimingSink;
    readonly crdtLogRepository: PSqlCrdtLogRepository;
    readonly wsOptions: RallarServerWsRouterOptions;
}

function createDefaultApiV1SystemInstallers(
    { input, runtime, nowEpochMs, timing, crdtLogRepository, wsOptions }: DefaultApiV1SystemInstallersInput
) {
    const configuration = input.configuration;
    const systemTiming = toTimingOnSink(configuration.observability, timing);
    return createApiV1SystemInstallers({
        database: input.databaseLifecycle.database,
        serviceId: myServerId,
        nowEpochMs,
        finishedRetentionMs: configuration.appInbox.finishedRetentionMs,
        topology: runtime.topologyServices,
        crdtLogRepository,
        crdtPolicies: configuration.crdt.documentTypePolicies,
        grantedWsTopics: configuration.grantedWsTopics,
        roomScopedWsTopics: configuration.roomScopedWsTopics,
        timing: systemTiming
    });
}

/** The process timing sink and its optional event-loop and heap samplers share one lifecycle owner. */
function startConfiguredApiTiming(
    observability: ApiV1Configuration['observability'],
    backgroundTasks: ApiV1BackgroundTaskLifecycle
): RallarTimingSink {
    const timing = createApiTimingSink(observability);
    const timers = createDefaultTimers();
    if (observability.timingLogs) {
        backgroundTasks.register(startEventLoopLagTiming({ timers, timing, serviceId: myServerId }));
    }
    backgroundTasks.register(startHeapSampleTiming({
        timers,
        timing: toTimingOnSink(observability, timing),
        serviceId: myServerId,
        intervalMs: observability.heapSampleIntervalMs,
        collectGarbage: resolveExposedGarbageCollector(globalThis),
        readMemoryUsage: () => process.memoryUsage(),
        readUptimeMs: () => performance.now()
    }));
    return timing;
}

interface DefaultRallarServerWsOptionsInput {
    readonly input: CreateDefaultRallarServerInput;
    readonly runtime: ApiV1Runtime;
    readonly nowEpochMs: () => number;
    readonly grantedTopics: WsGrantedTopicSet;
}

function createDefaultRallarServerWsOptions(
    { input, runtime, nowEpochMs, grantedTopics }: DefaultRallarServerWsOptionsInput
): RallarServerWsRouterOptions {
    return {
        grantedTopics,
        authorizeRoomMessage: createApiV1RoomWsAuthorizer(runtime.groupStateService, {
            readLifecyclePolicy: (ref) => runtime.topologyServices.groupStateRepository.readLifecyclePolicy(ref)
        }),
        readServerPublishAudience: createServerPublishRoomAudienceReader({
            readGroupSnapshot: async (ref) => await runtime.groupStateService.readCurrentSnapshot(ref),
            readPublicationAuthority: async (ref, topicId) =>
                await runtime.groupStateService.readCurrentPublicationAuthority(ref, topicId),
            nowEpochMs
        }),
        livePublication: createApiV1WsLivePublication({
            mode: input.configuration.database.pubSub,
            notification: input.databaseLifecycle.notification,
            nowEpochMs,
            deliveryDiagnostics: runtime.groupFormationMetrics.wsDelivery,
            decideDelivery: runtime.sessionRoutes.decideDelivery,
            clientStates: runtime.clientStateService
        }),
        fastMessages: runtime.fastMessages,
        ...input.ws
    };
}

interface ConfiguredApiV1RuntimeInput {
    readonly input: CreateDefaultRallarServerInput;
    readonly backgroundTasks: ApiV1BackgroundTaskLifecycle;
    readonly nowEpochMs: () => number;
    readonly timing: RallarTimingSink;
    readonly grantedTopics: WsGrantedTopicSet;
}

function createConfiguredApiV1Runtime(
    { input, backgroundTasks, nowEpochMs, timing, grantedTopics }: ConfiguredApiV1RuntimeInput
): ApiV1Runtime {
    const configuration = input.configuration;
    const database = input.databaseLifecycle.database;

    return createApiV1Runtime({
        database,
        readDated: input.databaseLifecycle.readDated,
        isDatabaseReachable: input.databaseLifecycle.isReachable,
        databasePubSubMode: configuration.database.pubSub,
        databaseConnections: configuration.database.applicationPool.maxConnections,
        databaseNotification: input.databaseLifecycle.notification,
        serviceId: myServerId,
        publisherStreamId: myRtcTopologyStreamId,
        queuePubSubPublisherId: myPublisherId,
        queuePubSubChannel: API_V1_QUEUE_BOX_KEY_CHANNEL,
        queuePubSubLocalBus: createLocalQueuePubSubBus(),
        wsRuntimeName: 'default-qbox-server',
        authCredentialSecret: configuration.authentication.credentialSecret,
        maxConcurrentPasswordDerivations: configuration.authentication.maxConcurrentPasswordDerivations,
        nowEpochMs,
        timing,
        outboxStageTiming: toTimingOnSink(configuration.observability, timing),
        principalGroupListTiming: toTimingOnSink(configuration.observability, timing),
        wsReceiptObserver: createApiV1WsReceiptObserver({
            enabled: configuration.observability.timingLogs,
            timing,
            serviceId: myServerId,
            publisherId: myPublisherId
        }),
        ...toConfiguredApiV1RuntimePolicies(configuration),
        grantedTopics,
        wsCapacityLimits: configuration.wsCapacityLimits,
        resilience: createApiV1MiddlewareResilience(
            configuration.topology.queueResilience,
            configuration.appInbox.retry
        ),
        backgroundTasks
    });
}

type ConfiguredApiV1RuntimePolicies = Pick<
    CreateApiV1RuntimeInput,
    | 'appInboxOptions'
    | 'appInboxNewLaneConcurrency'
    | 'appInboxNewLaneHeldRows'
    | 'appInboxFinishedRetentionMs'
    | 'disconnectedSessionRetentionMs'
    | 'stateEventRetention'
    | 'roomOwnedAppDataBindings'
    | 'groupCapacity'
    | 'groupCurrentSnapshotCacheMaxEntries'
    | 'groupFormationRecomputeDebounceMs'
    | 'groupFormationRecomputeMaxWaitMs'
    | 'topologyReplay'
    | 'replicaLink'
    | 'topologyDelivery'
    | 'adminClientIds'
    | 'refusedClientIds'
    | 'rtcTopologyOptions'
    | 'rttRefinementGateConfig'
    | 'crdtPolicies'
>;

function toConfiguredApiV1RuntimePolicies(configuration: ApiV1Configuration): ConfiguredApiV1RuntimePolicies {
    return {
        appInboxOptions: toApiAppInboxServiceOptions(configuration.appInbox),
        appInboxNewLaneConcurrency: configuration.appInbox.newLaneConcurrency,
        appInboxNewLaneHeldRows: configuration.appInbox.newLaneHeldRows,
        appInboxFinishedRetentionMs: configuration.appInbox.finishedRetentionMs,
        disconnectedSessionRetentionMs: configuration.clientSessions.disconnectedRetentionMs,
        stateEventRetention: configuration.stateEventRetention,
        roomOwnedAppDataBindings: configuration.group.roomOwnedAppDataBindings,
        groupCapacity: {
            scheduledSeatAlertsEnabled: Boolean(configuration.webPush),
            sessionOfferWindowsByApplication: configuration.group.sessionOfferWindowsByApplication,
            lobbyPoliciesByApplication: configuration.group.roomLobbyPoliciesByApplication,
            defaultMaxMembers: configuration.group.defaultMaxMembers
        },
        groupCurrentSnapshotCacheMaxEntries: configuration.group.currentSnapshotCacheMaxEntries,
        groupFormationRecomputeDebounceMs: configuration.topology.recompute.formationDebounceMs,
        groupFormationRecomputeMaxWaitMs: configuration.topology.recompute.formationMaxWaitMs,
        topologyReplay: configuration.topology.replay,
        topologyDelivery: configuration.topology.delivery,
        replicaLink: readApiReplicaLinkSettings(configuration.replicaLink),
        adminClientIds: configuration.authentication.adminClientIds,
        refusedClientIds: configuration.authentication.refusedClientIds,
        rtcTopologyOptions: configuration.topology.planning,
        rttRefinementGateConfig: configuration.topology.rttRefinement,
        crdtPolicies: configuration.crdt.documentTypePolicies
    };
}

interface DefaultApiV1RestInput {
    readonly courtData: Pick<RoomOwnedAppData, 'read'>;
    readonly input: CreateDefaultRallarServerInput;
    readonly runtime: ApiV1Runtime;
    readonly nowEpochMs: () => number;
    readonly timing: RallarTimingSink;
    readonly crdtLogRepository: PSqlCrdtLogRepository;
}

interface DefaultApiV1AdminServices {
    readonly admin: ApiV1AdminServices;
    readonly crdtAdminMutations: CrdtAdminMutations;
}

function createDefaultApiV1AdminServices(
    { input, runtime, nowEpochMs, timing, crdtLogRepository }: DefaultApiV1RestInput
): DefaultApiV1AdminServices {
    const configuration = input.configuration;
    const database = input.databaseLifecycle.database;
    const topology = runtime.topologyServices;
    const appAdminInboxService = runtime.appAdminInboxService;
    const appCrdtInboxService = runtime.appCrdtInboxService;
    if (!appAdminInboxService || !appCrdtInboxService) {
        throw new Error('Admin database mutations require AppInbox services');
    }
    const crdtAdminMutations = createCrdtAdminMutations({
        appCrdtInboxService,
        nowEpochMs,
        createId: () => crypto.randomUUID(),
        serviceId: myServerId
    });
    const admin = createApiV1AdminServices({
        database,
        databaseMode: configuration.database.mode,
        databasePubSubMode: configuration.database.pubSub,
        nowEpochMs,
        serviceId: myServerId,
        timing,
        readWebSocketStatus: () => readApiV1WebSocketStatus(runtime.wsQBoxServerService.socket),
        // Durable, never the snapshot cache: an operator explanation must not
        // read a policy that lags a cross-server write.
        readLifecyclePolicy: (ref) => topology.groupStateRepository.readLifecyclePolicy(ref),
        ...toApiV1AdminProcessReaders(runtime),
        crdtAdminRepository: crdtLogRepository,
        topologyQuery: topology.topologyQuery,
        clientStateService: runtime.clientStateService,
        groupStateService: runtime.groupStateService,
        appAdminInboxService,
        crdtAdminMutations,
        topologyInboxService: runtime.topologyInboxService
    });

    return { admin, crdtAdminMutations };
}

type ApiV1AdminProcessReaders = Pick<
    CreateApiV1AdminServicesInput,
    | 'readRtcTopologyMetrics'
    | 'resetRtcTopologyMetrics'
    | 'readGroupFormationMetrics'
    | 'resetGroupFormationMetrics'
    | 'readAlmReceipts'
    | 'readAlmReceiptLosses'
    | 'readAlmCapacity'
    | 'readAlmInboundLosses'
    | 'readCacheSizes'
    | 'readAlmDeliveredMarkers'
    | 'readAppOutboxExhaustedRows'
    | 'readReplicaLinks'
    | 'readRtcSignalCounts'
    | 'readFastMessageCounts'
>;

/** The admin read's counters this runtime holds in its own process memory. */
function toApiV1AdminProcessReaders(runtime: ApiV1Runtime): ApiV1AdminProcessReaders {
    const topology = runtime.topologyServices;
    return {
        readRtcTopologyMetrics: topology.readRtcTopologyMetrics,
        resetRtcTopologyMetrics: topology.resetRtcTopologyMetrics,
        readGroupFormationMetrics: runtime.groupFormationMetrics.readMetrics,
        resetGroupFormationMetrics: runtime.groupFormationMetrics.resetMetrics,
        readAlmReceipts: runtime.almReceiptDiagnostics.readDiagnostics,
        readAlmReceiptLosses: () => runtime.almReceiptLosses.getCounts(),
        readAlmCapacity: () => runtime.almCapacityCounts.getCounts(),
        readAlmInboundLosses: () => ({
            lostParks: runtime.almParkLosses.getLostParks(),
            droppedIdentityConflictNacks: runtime.almParkLosses.getDroppedIdentityConflictNacks(),
            droppedUnreachableListNacks: runtime.almParkLosses.getDroppedUnreachableListNacks()
        }),
        readCacheSizes: () => ({
            groupAudienceSnapshots: runtime.groupCurrentSnapshotCache.size(),
            groupAudienceMemberships: runtime.groupMembershipCache.size()
        }),
        readAlmDeliveredMarkers: runtime.readAlmDeliveredMarkers,
        readAppOutboxExhaustedRows: () => runtime.outboxQueueReader.getExhaustedRowCounts(),
        readReplicaLinks: runtime.readReplicaLinks,
        readRtcSignalCounts: runtime.readRtcSignalCounts,
        readFastMessageCounts: () => runtime.fastMessages.getCounts()
    };
}

/** Construct REST mutation owners before AppInbox registrations are sealed at server start. */
function createDefaultApiV1RestServices(rest: DefaultApiV1RestInput) {
    const { input, runtime, nowEpochMs, crdtLogRepository } = rest;
    const configuration = input.configuration;
    const runtimeStateRepository = new PSqlRuntimeStateRepository(input.databaseLifecycle.database);
    const authUserRepository = new AuthUserRepository(runtimeStateRepository);
    const matchmakingRepository = new MatchmakingRepository(runtimeStateRepository);
    const social = createDefaultApiV1SocialServices(rest, runtimeStateRepository, {
        authUserRepository,
        matchmakingRepository
    });
    const webPush = configuration.webPush ? new EventWebPush(configuration.webPush, fetch, nowEpochMs) : undefined;
    const { series, roomEvents } = createDefaultApiV1EventServices({ ...rest, webPush }, runtimeStateRepository, {
        repository: matchmakingRepository,
        invitations: social.eventInvitations,
        policiesByApplication: configuration.matchmaking.policiesByApplication,
        timing: rest.timing
    });
    const { tournaments, parties } = createDefaultApiV1CompetitionServices(rest, runtimeStateRepository);
    const { roomMoveLists, roomViewing } = createDefaultApiV1RoomPlayerServices(
        { ...rest, webPush },
        runtimeStateRepository
    );
    const { admin, crdtAdminMutations } = createDefaultApiV1AdminServices(rest);
    return createDefaultApiV1RouteInstallers({
        configuration,
        runtime,
        ...social,
        admin,
        crdtLogRepository,
        crdtAdminMutations,
        series,
        roomEvents,
        tournaments,
        parties,
        roomMoveLists,
        roomViewing,
        accountRemoval: createApiV1AccountRemoval({
            configuration,
            runtime,
            runtimeStateRepository,
            database: rest.input.databaseLifecycle.database,
            authUserRepository,
            matchmakingRepository,
            matchmakingMutation: social.matchmaking.mutation,
            partyMutation: parties.mutation,
            nowEpochMs
        }),
        authUserRepository,
        nowEpochMs
    });
}

type PushingRestInput = DefaultApiV1RestInput & {
    /** One sender for every alert; undefined without a Web Push key. */
    readonly webPush: EventWebPush | undefined;
};

interface SocialRepositories {
    readonly authUserRepository: AuthUserRepository;
    readonly matchmakingRepository: MatchmakingRepository;
}

type DefaultApiV1SocialServices = Pick<
    DefaultApiV1RouteInstallersInput,
    'friends' | 'matchmaking' | 'eventInvitations' | 'nearby' | 'nearbyAdmissions'
>;

function createDefaultApiV1SocialServices(
    { input, runtime, nowEpochMs, timing }: DefaultApiV1RestInput,
    runtimeStateRepository: PSqlRuntimeStateRepository,
    { authUserRepository, matchmakingRepository }: SocialRepositories
): DefaultApiV1SocialServices {
    const configuration = input.configuration;
    const services = {
        configuration,
        runtime,
        runtimeStateRepository,
        nowEpochMs,
        timing: toTimingOnSink(configuration.observability, timing)
    };
    const friends = createApiV1FriendsServices({ ...services, authUserRepository });
    const discovery = {
        appInbox: runtime.appInbox,
        runtime: runtimeStateRepository,
        groups: runtime.topologyServices.groupStateRepository,
        events: new RoomEventRepository(runtimeStateRepository),
        authSessions: runtime.authSessionRepository,
        nowEpochMs,
        timing
    };
    const admission = {
        ...discovery,
        serviceId: myServerId,
        finishedRetentionMs: configuration.appInbox.finishedRetentionMs
    };
    const eventInvitations = new EventInvitationService({
        ...admission,
        matchmaking: matchmakingRepository,
        scopes: configuration.group.eventInvitationScopes,
        mutations: runtime.groupStateService,
        parties: new PartyRepository(runtimeStateRepository, nowEpochMs),
        profiles: friends.profiles,
        friends: friends.service,
        friendLifetimeMs: configuration.friends.invitationLifetimeMs
    });
    const matchmaking = createApiV1MatchmakingServices({
        ...services,
        serviceId: myServerId,
        repository: matchmakingRepository,
        invitations: eventInvitations
    });
    return {
        friends,
        eventInvitations,
        matchmaking,
        nearbyAdmissions: new NearbyAdmissionService(admission),
        nearby: new NearbyService({
            ...discovery,
            createHandle: () => randomBytes(32).toString('hex')
        })
    };
}

type DefaultApiV1EventServices = Pick<DefaultApiV1RouteInstallersInput, 'series' | 'roomEvents'>;

function createDefaultApiV1EventServices(
    { input, runtime, nowEpochMs, courtData, webPush }: PushingRestInput,
    runtimeStateRepository: PSqlRuntimeStateRepository,
    eventMatches: NonNullable<TemporaryEventService.Dependencies['eventMatches']>
): DefaultApiV1EventServices {
    const configuration = input.configuration;
    const eventGroups = runtime.topologyServices.groupStateRepository;
    const eventConfig = {
        serviceId: myServerId,
        finishedRetentionMs: configuration.appInbox.finishedRetentionMs,
        handoverWindowMs: configuration.group.eventHandoverWindowMs,
        organizerIdsByApplication: configuration.group.eventOrganizerIdsByApplication,
        organizerIds: configuration.authentication.adminClientIds
    };
    const series = new GroupSessionSeriesService({
        offerWindowsByApplication: configuration.group.sessionOfferWindowsByApplication,
        handoverWindowMs: configuration.group.eventHandoverWindowMs,
        appInbox: runtime.appInbox,
        runtime: runtimeStateRepository,
        groups: eventGroups,
        authSessions: runtime.authSessionRepository,
        nowEpochMs,
        serviceId: myServerId,
        finishedRetentionMs: configuration.appInbox.finishedRetentionMs
    });
    const roomEvents = createDefaultApiV1RoomEvents({
        rest: { input, runtime, nowEpochMs, courtData, webPush },
        runtimeStateRepository,
        eventGroups,
        eventMatches,
        eventConfig
    });
    return { series, roomEvents };
}

interface DefaultApiV1RoomEventsInput {
    readonly eventMatches: NonNullable<TemporaryEventService.Dependencies['eventMatches']>;
    readonly rest: Pick<PushingRestInput, 'input' | 'runtime' | 'nowEpochMs' | 'courtData' | 'webPush'>;
    readonly runtimeStateRepository: PSqlRuntimeStateRepository;
    readonly eventGroups: ApiV1Runtime['topologyServices']['groupStateRepository'];
    readonly eventConfig: TemporaryEventService.Config;
}

function createDefaultApiV1RoomEvents(
    {
        rest: { input, runtime, nowEpochMs, courtData, webPush },
        runtimeStateRepository,
        eventGroups,
        eventConfig,
        eventMatches
    }: DefaultApiV1RoomEventsInput
): TemporaryEventService {
    const configuration = input.configuration;
    if (webPush) {
        installScheduledSeatAlerts({
            appInbox: runtime.appInbox,
            provider: webPush,
            groups: eventGroups,
            nowEpochMs,
            retentionMs: configuration.appInbox.finishedRetentionMs,
            database: input.databaseLifecycle.database,
            outboxQueueReader: runtime.outboxQueueReader
        });
    }
    const roomEvents = new TemporaryEventService({
        courtDeployments: {
            policies: configuration.group.guestEventPoliciesByApplication,
            data: courtData,
            moveLists: new RoomMoveListRepository(runtimeStateRepository)
        },
        eventMatches,
        webPush,
        appInbox: runtime.appInbox,
        runtime: runtimeStateRepository,
        groups: eventGroups,
        authSessions: runtime.authSessionRepository,
        roomAccess: new EventRoomAccessEffects({
            ...eventConfig,
            groups: eventGroups,
            sessions: runtime.authSessionRepository
        }),
        nowEpochMs
    }, eventConfig);
    roomEvents.listen({ database: input.databaseLifecycle.database, outboxQueueReader: runtime.outboxQueueReader });
    return roomEvents;
}

type DefaultApiV1CompetitionServices = Pick<DefaultApiV1RouteInstallersInput, 'tournaments' | 'parties'>;

function createDefaultApiV1CompetitionServices(
    { input, runtime, nowEpochMs, timing }: DefaultApiV1RestInput,
    runtimeStateRepository: PSqlRuntimeStateRepository
): DefaultApiV1CompetitionServices {
    const configuration = input.configuration;
    const tournaments = createApiV1TournamentServices({
        configuration,
        runtime,
        runtimeStateRepository,
        nowEpochMs,
        serviceId: myServerId
    });
    const parties = createApiV1PartyServices({
        configuration,
        runtime,
        runtimeStateRepository,
        nowEpochMs,
        timing: toTimingOnSink(configuration.observability, timing)
    });
    return { tournaments, parties };
}

type DefaultApiV1RoomPlayerServices = Pick<DefaultApiV1RouteInstallersInput, 'roomMoveLists' | 'roomViewing'>;

/** What the players of any room can keep in it: a move list, and their agreement that outsiders may view the room. */
function createDefaultApiV1RoomPlayerServices(
    rest: PushingRestInput,
    runtimeStateRepository: PSqlRuntimeStateRepository
): DefaultApiV1RoomPlayerServices {
    const { input, runtime, nowEpochMs } = rest;
    return {
        roomMoveLists: createDefaultApiV1RoomMoveLists(rest, runtimeStateRepository),
        roomViewing: new RoomViewingService({
            appInbox: runtime.appInbox,
            groups: runtime.topologyServices.groupStateRepository,
            viewings: new RoomViewingRepository(runtimeStateRepository),
            nowEpochMs,
            createViewingId: () => crypto.randomUUID()
        }, { serviceId: myServerId, finishedRetentionMs: input.configuration.appInbox.finishedRetentionMs })
    };
}

function createDefaultApiV1RoomMoveLists(
    { input, runtime, nowEpochMs, webPush }: PushingRestInput,
    runtimeStateRepository: PSqlRuntimeStateRepository
): DefaultApiV1RouteInstallersInput['roomMoveLists'] {
    const retentionMs = input.configuration.appInbox.finishedRetentionMs;
    const rooms = {
        appInbox: runtime.appInbox,
        groups: runtime.topologyServices.groupStateRepository,
        moveLists: new RoomMoveListRepository(runtimeStateRepository),
        turnAlerts: new RoomTurnAlertRepository(runtimeStateRepository),
        nowEpochMs
    };
    const { change } = new RoomMoveListService(
        { ...rooms, turnAlerts: webPush ? rooms.turnAlerts : null, random: drawForDeal },
        { serviceId: myServerId, finishedRetentionMs: retentionMs }
    );
    if (!webPush) {
        return { change, moveLists: rooms.moveLists, turnAlerts: null };
    }
    installRoomTurnAlerts({
        ...rooms,
        provider: webPush,
        retentionMs,
        database: input.databaseLifecycle.database,
        outboxQueueReader: runtime.outboxQueueReader
    });
    return { change, moveLists: rooms.moveLists, turnAlerts: new RoomTurnAlertService(rooms).change };
}

interface DefaultApiV1RouteInstallersInput {
    readonly configuration: ApiV1Configuration;
    readonly runtime: ApiV1Runtime;
    readonly admin: ApiV1AdminServices;
    readonly crdtLogRepository: PSqlCrdtLogRepository;
    readonly crdtAdminMutations: CrdtAdminMutations;
    readonly authUserRepository: AuthUserRepository;
    readonly friends: ApiV1FriendsServices;
    readonly eventInvitations: EventInvitationService;
    readonly matchmaking: Omit<MatchmakingRouteDependencies, 'requireSession'>;
    readonly series: GroupSessionSeriesService;
    readonly nearby: NearbyService;
    readonly nearbyAdmissions: NearbyAdmissionService;
    readonly roomEvents: TemporaryEventService;
    readonly tournaments: Omit<TournamentRouteDependencies, 'requireSession'>;
    readonly parties: Omit<PartyRouteDependencies, 'requireSession'>;
    readonly roomMoveLists: CreateApiV1RouteInstallersInput['roomMoveLists'];
    readonly roomViewing: CreateApiV1RouteInstallersInput['roomViewing'];
    readonly accountRemoval: AccountRemovalService;
    readonly nowEpochMs: () => number;
}

function createDefaultApiV1RouteInstallers({
    configuration,
    runtime,
    admin,
    crdtLogRepository,
    crdtAdminMutations,
    friends,
    matchmaking,
    series,
    nearby,
    nearbyAdmissions,
    eventInvitations,
    roomEvents,
    tournaments,
    parties,
    roomMoveLists,
    roomViewing,
    accountRemoval,
    authUserRepository,
    nowEpochMs
}: DefaultApiV1RouteInstallersInput) {
    const topology = runtime.topologyServices;
    const access = {
        groupStateService: runtime.groupStateService,
        nowEpochMs,
        isTemporaryGroupAvailable: topology.groupStateRepository.isTemporaryGroupAvailable.bind(
            topology.groupStateRepository
        )
    };
    return createApiV1RouteInstallers({
        eventInvitations: { service: eventInvitations, scopes: configuration.group.eventInvitationScopes, access },
        runtime,
        topology,
        admin,
        crdtLogRepository,
        crdtMutations: crdtAdminMutations,
        nearby: {
            configuration: configuration.nearby,
            service: nearby,
            nowEpochMs,
            admissions: nearbyAdmissions,
            access
        },
        friends,
        matchmaking,
        series,
        roomEvents,
        tournaments,
        parties,
        roomMoveLists,
        roomViewing,
        accountRemoval,
        authUserRepository,
        ...toApiV1RouteConfiguration(configuration, runtime),
        nowEpochMs,
        createTokenId: () => crypto.randomUUID()
    });
}

type ApiV1RouteConfiguration = Pick<
    CreateApiV1RouteInstallersInput,
    | 'authentication'
    | 'operatorToken'
    | 'publicConfiguration'
    | 'build'
    | 'ice'
    | 'guestTransferWindowMsByApplication'
    | 'guestBookingByApplication'
    | 'guestEventPolicies'
    | 'temporaryRoomPolicies'
    | 'groupAdmission'
    | 'groupDefaultMaxMembers'
    | 'strictReadAuthorization'
    | 'stateEventRetention'
>;

function toApiV1RouteConfiguration(configuration: ApiV1Configuration, runtime: ApiV1Runtime): ApiV1RouteConfiguration {
    return {
        authentication: {
            adminClientIds: configuration.authentication.adminClientIds,
            agentSessionTicketTtlMs: configuration.authentication.agentSessionTicketTtlMs,
            rateLimits: configuration.authentication.rateLimits,
            registrationInvitationCode: configuration.authentication.registrationInvitationCode,
            registrationMode: configuration.authentication.registrationMode,
            sessionTtlMs: configuration.authentication.sessionTtlMs,
            staticClients: configuration.authentication.staticClients,
            webSocketTicketTtlMs: configuration.authentication.webSocketTicketTtlMs
        },
        operatorToken: configuration.blackBox.operatorToken,
        publicConfiguration: {
            ...toApiV1PublicConfiguration(configuration.publicApi),
            serverPeerId: runtime.wsQBoxServerService.name
        },
        build: configuration.publicApi.build,
        ice: configuration.ice,
        guestTransferWindowMsByApplication: configuration.group.guestTransferWindowMsByApplication,
        guestBookingByApplication: configuration.group.guestBookingByApplication,
        guestEventPolicies: configuration.group.guestEventPoliciesByApplication,
        temporaryRoomPolicies: configuration.group.temporaryRoomPoliciesByApplication,
        groupAdmission: configuration.group.admission,
        groupDefaultMaxMembers: configuration.group.defaultMaxMembers,
        strictReadAuthorization: configuration.stateApi.strictReadAuthorization,
        stateEventRetention: configuration.stateEventRetention
    };
}
