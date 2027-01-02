import { createServerWsQBoxALReceiptRecordStores } from '@shared-server/al-runtime/postgres/create-p-sql-al-receipt-record-stores.ts';
import {
    configureServerWsQBoxALRuntimeStores,
    resolveServerWsQBoxALInboundRuntimeStores,
    resolveServerWsQBoxALOutboundRuntimeStores,
    toServerWsQBoxALOutboundAdmissionNamespace,
    toServerWsQBoxALRuntimeStoreId,
    type CreateDefaultPSqlALRuntimeStoresInput
} from '@shared-server/al-runtime/postgres/create-p-sql-al-runtime-stores.ts';
import { decodeRoomOwnedAppDataBindings, type RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import {
    RESOURCE_INBOX_EXPIRY_EVICTION_INTERVAL_MS,
    startResourceInboxExpiryEviction
} from '@shared-server/queuebox/postgres/resource-inbox-maintenance.ts';
import {
    normalizeAppInboxOptions,
    validateAppInboxAttemptDeadlineMargin,
    type AppInboxOptions
} from '@shared-server/rallar-system/app-inbox/app-inbox-options.ts';
import { AppOutboxType } from '@shared-server/rallar-system/app-outbox/app-outbox-type.ts';
import { installDurableDeadline } from '@shared-server/rallar-system/app-outbox/install-durable-deadline.ts';
import {
    DEFAULT_LOST_WS_CONNECTION_HOLDER_POLL_INTERVAL_MSECS,
    startLostWsConnectionHolderReconciliation
} from '@shared-server/rallar-system/client-state/connection-holder/start-lost-ws-connection-holder-reconciliation.ts';
import { validateWsConnectionHolderRetirement } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-loss-bound.ts';
import { createWsConnectionHolderRecordReader } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record-reader.ts';
import { DirectMessageRoomCheck } from '@shared-server/rallar-system/communication/direct-message-room-check.ts';
import { installFastMessageDelivery } from '@shared-server/rallar-system/communication/install-fast-message-delivery.ts';
import { installRtcSignalDelivery } from '@shared-server/rallar-system/communication/install-rtc-signal-delivery.ts';
import { GroupLobbyExpiry } from '@shared-server/rallar-system/group-state/lobby/group-lobby-expiry.ts';
import { GROUPS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import type { GroupPolicyCapacityConfig } from '@shared-server/rallar-system/group-state/policy/group-membership-admission-policy.ts';
import { startPresenceExpiryReconciliation } from '@shared-server/rallar-system/group-state/presence/reconcile-expired-group-presence.ts';
import {
    startGroupRetentionReconciliation
} from '@shared-server/rallar-system/group-state/retention/reconcile-group-retention.ts';
import {
    decodeGroupGuestSeatDeadline,
    GROUP_GUEST_SEAT_DEADLINE_TOPIC,
    groupGuestSeatDeadlineRoute
} from '@shared-server/rallar-system/group-state/schedule/group-guest-seat-deadline.ts';
import { GroupSessionDeadlineService } from '@shared-server/rallar-system/group-state/schedule/group-session-deadline-service.ts';
import { toSessionSeatSettlement } from '@shared-server/rallar-system/group-state/schedule/group-session-deadline.ts';
import { GroupSessionViewWatch } from '@shared-server/rallar-system/group-state/schedule/group-session-view-watch.ts';
import {
    decodeGroupTimelineDeadline,
    GROUP_TIMELINE_DEADLINE_TOPIC,
    groupTimelineDeadlineRoute,
    toTimelineSettlementCommand
} from '@shared-server/rallar-system/group-state/schedule/group-timeline-deadline.ts';
import { installGroupSessionDeadline } from '@shared-server/rallar-system/group-state/schedule/install-group-session-deadline.ts';
import { createRallarMiddleware } from '@shared-server/rallar-system/middleware/create-rallar-middleware.ts';
import type { CreateRallarMiddlewareOptions } from '@shared-server/rallar-system/middleware/rallar-middleware-construction.ts';
import type { RallarMiddlewareRuntime } from '@shared-server/rallar-system/middleware/rallar-middleware-runtime.ts';
import { createRallarALOutboundCapturedPolicyTiming } from '@shared-server/rallar-system/observability/al-outbound-captured-policy-timing.ts';
import { createRallarALOutboundDequeueTiming } from '@shared-server/rallar-system/observability/al-outbound-dequeue-timing.ts';
import {
    createRallarAlmReceiptDiagnosticsRecorder,
    RALLAR_ALM_RECEIPT_DIAGNOSTICS_CAPACITY,
    type RallarAlmReceiptDiagnosticsRecorder
} from '@shared-server/rallar-system/observability/alm-receipt-diagnostics.ts';
import { createRallarPSqlReleaseTiming } from '@shared-server/rallar-system/observability/p-sql-release-timing.ts';
import type { RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import { DEFAULT_PRESENCE_EXPIRY_RECONCILIATION_INTERVAL_MSECS } from '@shared-server/rallar-system/presence/session-expiry.ts';
import type { AppInboxCompletionNoticeChannel } from '@shared-server/rallar-system/queue-pubsub/app-inbox-completion-notice.ts';
import { RoomViewAudience } from '@shared-server/rallar-system/room-viewing/room-view-audience.ts';
import { RoomViewRelay } from '@shared-server/rallar-system/room-viewing/room-view-relay.ts';
import { RoomViewingReader } from '@shared-server/rallar-system/room-viewing/room-viewing-reader.ts';
import { RoomViewingRepository } from '@shared-server/rallar-system/room-viewing/room-viewing-repository.ts';
import { RtcRttInboxService } from '@shared-server/rallar-system/rtc-rtt/inbox/rtc-rtt-inbox-service.ts';
import {
    initRtcRttReceiptFamilyCleanup
} from '@shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-receipt-cleanup.ts';
import { RtcRttRepository } from '@shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-repository.ts';
import {
    RTC_RTT_PROTECTED_RUNTIME_STATE_NAMESPACES
} from '@shared-server/rallar-system/rtc-rtt/persistence/rtc-rtt-runtime-namespaces.ts';
import { TopologyInboxService } from '@shared-server/rallar-system/topology/inbox/topology-inbox-service.ts';
import { TournamentViewWatch } from '@shared-server/rallar-system/tournaments/tournament-view-watch.ts';
import { ViewWatchRepository } from '@shared-server/rallar-system/view-watch/view-watch-repository.ts';
import { ViewWatchService } from '@shared-server/rallar-system/view-watch/view-watch-service.ts';
import { WsOutboxProvenanceReader } from '@shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts';
import {
    readPrincipalSessionIds,
    readPrincipalSessions,
    type PrincipalSessionReader
} from '@shared-server/rallar-system/websocket/read-principal-session-ids.ts';
import type { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import type { SessionRouteHandover } from '@shared-server/rallar-system/websocket/session-route/session-route-handover.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { RuntimeStateExpiryWorker } from '@shared-server/runtime-state/postgres/runtime-state-expiry-worker.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type {
    ALInboundRuntimeStores,
    ALVolatileInboundRuntimeStores
} from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { ALInboundParkLosses } from '@shared/alm/inbound/lane/al-inbound-park-losses.ts';
import type { RallarCrdtDocumentTypePolicy } from '@shared/crdt/mod.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import { createDefaultBackgroundTimers } from '@shared/resilience/timers.ts';
import type { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { WsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import type { WsQueueBoxServerCapacityLimits } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import { WsQueueBoxServerReceiptLosses } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts';
import type { WsQueueBoxServerReceiptObserver } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-observation.ts';

import { startStateEventRetention } from '@shared-server/rallar-system/state-events/retention/start-state-event-retention.ts';
import type { StateEventRetention } from '@shared-server/rallar-system/state-events/retention/state-event-retention.ts';
import type {
    ApiV1DatabaseConfiguration,
    ApiV1TopologyDeliveryConfiguration,
    ApiV1TopologyReplayConfiguration
} from '../configuration/api-v1-configuration.ts';
import { findCurrentClientSnapshot } from '../crdt/create-api-crdt-document-authorizer.ts';
import type { ApiV1DatabaseNotificationPort } from '../db/api-v1-database-lifecycle.ts';
import {
    API_V1_LIVE_WS_NOTICE_CHANNEL,
    createApiV1LiveWsNoticeTransport
} from '../db/api-v1-live-ws-notice-transport.ts';
import { createApiV1AppInboxCompletionNotices } from '../db/create-postgres-app-inbox-completion-notice-transport.ts';
import type { ReadDated } from '../db/dated-database-read.ts';
import type { LocalQueuePubSubBus } from '../db/local-queue-pubsub-bridge.ts';
import { createApiDirectMessageRoomReader } from '../group-state/create-api-direct-message-room-reader.ts';
import {
    readAuthorisedWsConnectionEligibility,
    readAuthorisedWsConnectionIdentity
} from '../runtime/rtc-topology/authorised-ws-connection-registry.ts';
import {
    createApiRtcTopologyQueuePubSubBridge
} from '../runtime/rtc-topology/create-api-rtc-topology-queue-pub-sub-bridge.ts';
import {
    createApiRtcTopologyRuntime,
    type ApiRtcTopologyRuntime
} from '../runtime/rtc-topology/create-api-rtc-topology-runtime.ts';
import { createRtcDeadLinkReportInboxService } from '../runtime/rtc-topology/create-rtc-dead-link-report-inbox-service.ts';
import {
    startApiReplicaLinks,
    type ApiReplicaLinks,
    type ApiReplicaLinkSettings
} from '../runtime/start-api-replica-links.ts';
import {
    createApiStateSnapshotReadSelectors,
    type ApiStateSnapshotReadSelectors
} from '../services/create-api-state-snapshot-read-selectors.ts';
import { filterEligibleLiveWsSessionIds } from '../services/filter-eligible-live-ws-session-ids.ts';
import {
    runRuntimeStateExpiryStartupBarrier,
    type RuntimeStateExpiryStartupGeneration
} from '../services/runtime-state-expiry-startup.ts';
import { createStateEventRetentionInboxService } from '../state-event-retention/create-state-event-retention-inbox-service.ts';
import type { ApiV1BackgroundTaskLifecycle } from './api-v1-background-task-lifecycle.ts';
import { requireApiV1Runtime, type ApiV1Runtime } from './api-v1-runtime.ts';
import { createApiV1AppInbox } from './create-api-v1-app-inbox.ts';
import { createApiV1CapturedRecipientEligibilityFilters } from './create-api-v1-captured-recipient-eligibility-filters.ts';
import {
    createApiV1MutationRuntime,
    type ApiV1MutationRuntime,
    type CreateApiV1MutationRuntimeInput
} from './create-api-v1-mutation-runtime.ts';
import { createApiV1SessionRouteHandover } from './create-api-v1-session-route-handover.ts';
import {
    createApiV1TopologyServices,
    type ApiV1TopologyServices,
    type CreateApiV1TopologyServicesInput
} from './create-api-v1-topology-services.ts';
import {
    API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT,
    createApiV1WsConnectionHolderLeases
} from './create-api-v1-ws-connection-holder-leases.ts';

export interface CreateApiV1RuntimeInput {
    readonly roomOwnedAppDataBindings: readonly RoomOwnedAppData.Binding[];
    readonly database: PSqlSql;
    /** The reads of a room that an RTC signal names: the check counts its second from their date (D1279). */
    readonly readDated: ReadDated;
    /** Undefined for a database inside this process. */
    readonly isDatabaseReachable: (() => Promise<boolean>) | undefined;
    readonly serviceId: string;
    readonly publisherStreamId: string;
    readonly queuePubSubPublisherId: string;
    readonly queuePubSubChannel: string;
    readonly queuePubSubLocalBus: LocalQueuePubSubBus;
    readonly wsRuntimeName: string;
    readonly authCredentialSecret: string;
    readonly maxConcurrentPasswordDerivations: number;
    readonly nowEpochMs: () => number;
    readonly timing: RallarTimingSink;
    readonly outboxStageTiming?: RallarTimingSink;
    /** Present only while timing is on: one line per strict principal group list. */
    readonly principalGroupListTiming?: RallarTimingSink;
    readonly wsReceiptObserver?: WsQueueBoxServerReceiptObserver;
    readonly appInboxOptions: AppInboxOptions;
    readonly appInboxNewLaneConcurrency: number;
    readonly appInboxNewLaneHeldRows: number;
    readonly appInboxFinishedRetentionMs: number;
    readonly disconnectedSessionRetentionMs: number;
    readonly stateEventRetention: StateEventRetention.Limits;
    readonly groupCapacity: GroupPolicyCapacityConfig;
    readonly groupCurrentSnapshotCacheMaxEntries: number;
    readonly groupFormationRecomputeDebounceMs: number;
    readonly groupFormationRecomputeMaxWaitMs: number;
    readonly databasePubSubMode: ApiV1DatabaseConfiguration['pubSub'];
    /** How many connections the pool behind `database` has at most. */
    readonly databaseConnections: number;
    readonly databaseNotification: ApiV1DatabaseNotificationPort | null;
    readonly topologyReplay: ApiV1TopologyReplayConfiguration;
    readonly topologyDelivery: ApiV1TopologyDeliveryConfiguration;
    /** The link listener, this process's certificate and the address it publishes; absent, it starts no links. */
    readonly replicaLink?: ApiReplicaLinkSettings;
    readonly adminClientIds: readonly string[];
    readonly refusedClientIds: readonly string[];
    readonly rtcTopologyOptions: CreateApiV1TopologyServicesInput['rtcTopologyOptions'];
    readonly rttRefinementGateConfig: CreateApiV1TopologyServicesInput['rttRefinementGateConfig'];
    readonly crdtPolicies: readonly RallarCrdtDocumentTypePolicy[];
    /** The router's granted topics, read by the target resolver and the outbox re-check (D498). */
    readonly grantedTopics: WsGrantedTopicSet;
    /** The figures the WS server's capacity gates judge by, as configured; the admin read reports them. */
    readonly wsCapacityLimits: WsQueueBoxServerCapacityLimits;
    readonly resilience: CreateApiV1MutationRuntimeInput['resilience'];
    readonly backgroundTasks: ApiV1BackgroundTaskLifecycle;
}

interface StartRuntimeStateExpiryInput {
    readonly database: PSqlSql;
    readonly nowEpochMs: () => number;
    readonly runtimeStateRepository: ApiV1MutationRuntime['runtimeStateRepository'];
    readonly startupGeneration: RuntimeStateExpiryStartupGeneration;
}

interface StartMutationInfrastructureInput {
    readonly runtime: CreateApiV1RuntimeInput;
    readonly mutation: ApiV1MutationRuntime;
    readonly startupGeneration: RuntimeStateExpiryStartupGeneration;
}

interface CreateSharedMiddlewareInput {
    readonly backgroundTasks: ApiV1BackgroundTaskLifecycle;
    readonly mutation: ApiV1MutationRuntime;
    readonly appInboxCompletionNotices: AppInboxCompletionNoticeChannel | undefined;
    readonly rtcTopology: ApiRtcTopologyRuntime;
    readonly topology: ApiV1TopologyServices;
    readonly readiness: Promise<void>;
    readonly sessionRoutes: SessionRouteHandover;
    readonly wsRuntimeName: string;
    readonly queuePubSubChannel: string;
    readonly queuePubSubPublisherId: string;
    readonly queuePubSubLocalBus: LocalQueuePubSubBus;
    readonly databasePubSubMode: ApiV1DatabaseConfiguration['pubSub'];
    readonly databaseNotification: ApiV1DatabaseNotificationPort | null;
    readonly timing: RallarTimingSink;
    readonly outboxStageTiming?: RallarTimingSink;
    readonly wsReceiptObserver?: WsQueueBoxServerReceiptObserver;
    readonly almReceiptDiagnostics: RallarAlmReceiptDiagnosticsRecorder;
    readonly almReceiptLosses: WsQueueBoxServerReceiptLosses;
    readonly almCapacityCounts: WsQueueBoxServerCapacityCounts;
    readonly almParkLosses: ALInboundParkLosses;
    readonly inboundStores: ALInboundRuntimeStores;
    readonly grantedTopics: WsGrantedTopicSet;
    readonly nowEpochMs: () => number;
}

interface ApiV1RuntimeTopology {
    readonly rtcTopology: ApiRtcTopologyRuntime;
    readonly topology: ApiV1TopologyServices;
    readonly replicaLinks: ApiReplicaLinks;
    /** Settles once the topology work is ready and this process's links carry signals or had their time. */
    readonly readiness: Promise<void>;
}

export function createApiV1Runtime(input: CreateApiV1RuntimeInput): ApiV1Runtime {
    decodeRoomOwnedAppDataBindings(input.roomOwnedAppDataBindings);
    requireRuntimeLeaseRelations(input);
    const startupGeneration = input.backgroundTasks.beginStartupGeneration();
    const almReceiptDiagnostics = createRallarAlmReceiptDiagnosticsRecorder({
        nowEpochMs: input.nowEpochMs,
        capacity: RALLAR_ALM_RECEIPT_DIAGNOSTICS_CAPACITY
    });
    const almReceiptLosses = new WsQueueBoxServerReceiptLosses();
    const almCapacityCounts = new WsQueueBoxServerCapacityCounts(input.wsCapacityLimits);
    const almParkLosses = new ALInboundParkLosses();
    const appInboxCompletionNotices = createApiV1AppInboxCompletionNotices({
        mode: input.databasePubSubMode,
        notification: input.databaseNotification,
        publisherId: input.queuePubSubPublisherId
    });
    const mutation = createApiV1MutationRuntime(toMutationRuntimeInput(input, appInboxCompletionNotices));
    const { rtcTopology, topology, replicaLinks, readiness } = createRuntimeTopology(input, mutation);
    startMutationInfrastructure({ runtime: input, mutation, startupGeneration });
    const inboundStores = resolveServerWsQBoxALInboundRuntimeStores(input.wsRuntimeName);
    const parts: ApiV1RuntimeParts = {
        input,
        mutation,
        appInboxCompletionNotices,
        rtcTopology,
        topology,
        replicaLinks,
        readiness,
        sessionRoutes: createApiV1SessionRouteHandover({
            holderId: input.publisherStreamId,
            socketServer: mutation.webSocketServer,
            database: input.database,
            mode: input.databasePubSubMode,
            notification: input.databaseNotification,
            links: replicaLinks,
            isOwnLeaseValid: () => rtcTopology.hasValidLease(),
            deliveryDiagnostics: mutation.groupFormationMetrics.wsDelivery
        }),
        almReceiptDiagnostics,
        almReceiptLosses,
        almCapacityCounts,
        almParkLosses,
        inboundStores
    };
    const runtime = createSharedMiddleware(toSharedMiddlewareInput(parts));
    return startApiV1RuntimeServices({ ...parts, runtime });
}

interface ApiV1RuntimeParts extends ApiV1RuntimeTopology {
    readonly input: CreateApiV1RuntimeInput;
    readonly mutation: ApiV1MutationRuntime;
    readonly appInboxCompletionNotices: AppInboxCompletionNoticeChannel | undefined;
    /** Built before the middleware, whose notice subscriber asks it; started after, before the first socket opens. */
    readonly sessionRoutes: SessionRouteHandover;
    readonly almReceiptDiagnostics: RallarAlmReceiptDiagnosticsRecorder;
    readonly almReceiptLosses: WsQueueBoxServerReceiptLosses;
    readonly almCapacityCounts: WsQueueBoxServerCapacityCounts;
    readonly almParkLosses: ALInboundParkLosses;
    readonly inboundStores: ALInboundRuntimeStores;
}

interface StartApiV1RuntimeServicesInput extends ApiV1RuntimeParts {
    readonly runtime: RallarMiddlewareRuntime;
}

function toSharedMiddlewareInput(parts: ApiV1RuntimeParts): CreateSharedMiddlewareInput {
    const { input } = parts;
    return {
        backgroundTasks: input.backgroundTasks,
        mutation: parts.mutation,
        appInboxCompletionNotices: parts.appInboxCompletionNotices,
        rtcTopology: parts.rtcTopology,
        topology: parts.topology,
        readiness: parts.readiness,
        sessionRoutes: parts.sessionRoutes,
        wsRuntimeName: input.wsRuntimeName,
        queuePubSubChannel: input.queuePubSubChannel,
        queuePubSubPublisherId: input.queuePubSubPublisherId,
        queuePubSubLocalBus: input.queuePubSubLocalBus,
        databasePubSubMode: input.databasePubSubMode,
        databaseNotification: input.databaseNotification,
        timing: input.timing,
        outboxStageTiming: input.outboxStageTiming,
        wsReceiptObserver: input.wsReceiptObserver,
        almReceiptDiagnostics: parts.almReceiptDiagnostics,
        almReceiptLosses: parts.almReceiptLosses,
        almCapacityCounts: parts.almCapacityCounts,
        almParkLosses: parts.almParkLosses,
        inboundStores: parts.inboundStores,
        grantedTopics: input.grantedTopics,
        nowEpochMs: input.nowEpochMs
    };
}

/** The AppInbox and the workers that enqueue to it start once the middleware owns its queue. */
function startApiV1RuntimeServices(services: StartApiV1RuntimeServicesInput): ApiV1Runtime {
    const { input, mutation, runtime, inboundStores, sessionRoutes } = services;
    const appInbox = createApiV1AppInbox({ mutation, runtime, timing: input.timing });
    input.backgroundTasks.register(() => appInbox.stop());
    startGroupMaintenance({ runtime, mutation, input });
    input.backgroundTasks.register(sessionRoutes.start());
    startSessionDeadlines({ appInbox, runtime, mutation, input });
    startGroupLobbyExpiry({ appInbox, runtime, mutation, input });
    installGroupDurableDeadlines({ runtime, input });
    const viewWatches = createViewWatchService(appInbox, mutation, input.nowEpochMs);
    const direct = installApiDirectMessageDeliveries(services);
    return requireApiV1Runtime({
        runtime,
        appInbox,
        viewWatches,
        sessionRoutes,
        authSessionRepository: mutation.authSessionRepository,
        runtimeStateReader: mutation.runtimeStateRepository,
        passwordDerivationAdmission: mutation.passwordDerivationAdmission,
        ...createRuntimeStateQueries(mutation, input.timing),
        groupFormationMetrics: mutation.groupFormationMetrics,
        almReceiptDiagnostics: services.almReceiptDiagnostics,
        almReceiptLosses: services.almReceiptLosses,
        almCapacityCounts: services.almCapacityCounts,
        almParkLosses: services.almParkLosses,
        readAlmDeliveredMarkers: () => inboundStores.admissionStore.readDeliveredMarkerCount(input.nowEpochMs()),
        readReplicaLinks: () => services.replicaLinks.read(),
        ...direct,
        ...installRoomViewRelay(services),
        groupCurrentSnapshotCache: mutation.groupCurrentSnapshotCache,
        groupMembershipCache: mutation.groupMembershipCache,
        topologyServices: services.topology,
        rtcDeadLinkReports: createRtcDeadLinkReportInboxService({
            runtime,
            mutation,
            topology: services.topology,
            topologyPublicationRepository: services.rtcTopology.publicationRepository,
            timing: input.timing,
            nowEpochMs: input.nowEpochMs
        }),
        backgroundTasks: input.backgroundTasks
    });
}

/** Signals, fast messages and live values share the room check, so a room is read once a second however many it takes. */
function installApiDirectMessageDeliveries(
    { input, mutation, runtime, topology, sessionRoutes, replicaLinks }: StartApiV1RuntimeServicesInput
): Pick<ApiV1Runtime, 'readRtcSignalCounts' | 'fastMessages'> {
    const roomCheck = new DirectMessageRoomCheck({
        readRoom: createApiDirectMessageRoomReader({
            readDated: input.readDated,
            snapshots: mutation.groupCurrentSnapshotCache,
            policies: topology.groupStateRepository
        }),
        nowEpochMs: input.nowEpochMs,
        // A message that waits does not keep a stopping process alive.
        timers: { ...createDefaultBackgroundTimers(), nowMs: () => performance.now() },
        databaseConnections: input.databaseConnections
    });
    input.backgroundTasks.register(() => roomCheck.stop());
    const shared = {
        service: runtime.wsQBoxServerService,
        links: replicaLinks,
        decideDelivery: sessionRoutes.decideDelivery,
        roomCheck,
        nowEpochMs: input.nowEpochMs
    };
    const rtcSignals = installRtcSignalDelivery({
        ...shared,
        turns: new KeyedSerialRuns(),
        timing: input.outboxStageTiming,
        ownStreamId: input.publisherStreamId
    });
    return {
        readRtcSignalCounts: () => ({ ...rtcSignals.getCounts(), lateRoomReads: roomCheck.getLateReadCount() }),
        fastMessages: installFastMessageDelivery(shared)
    };
}

/** The views that players send for people outside their room. Nothing of it is stored. */
function installRoomViewRelay(
    { input, mutation, runtime, replicaLinks }: StartApiV1RuntimeServicesInput
): Pick<ApiV1Runtime, 'roomViewAudience' | 'roomViewRelay'> {
    const timers = { ...createDefaultBackgroundTimers(), nowMs: () => performance.now() };
    const reader = new RoomViewingReader({
        groups: mutation.groupsRepository,
        viewings: new RoomViewingRepository(mutation.runtimeStateRepository),
        nowEpochMs: input.nowEpochMs,
        timers
    });
    const roomViewAudience = new RoomViewAudience({
        reader,
        observers: runtime.wsQBoxServerService.sessionViewObservers,
        timers
    });
    input.backgroundTasks.register(() => roomViewAudience.stop());
    return {
        roomViewAudience,
        roomViewRelay: new RoomViewRelay({
            reader,
            audience: roomViewAudience,
            links: replicaLinks,
            nowEpochMs: input.nowEpochMs
        })
    };
}

function startGroupLobbyExpiry({ appInbox, runtime, mutation, input }: StartGroupDeadlinesInput): void {
    const lobbyExpiry = new GroupLobbyExpiry({
        appInbox,
        database: input.database,
        groups: mutation.groupsRepository,
        nowEpochMs: input.nowEpochMs,
        serviceId: input.serviceId,
        retentionMs: input.appInboxFinishedRetentionMs
    });
    lobbyExpiry.listen(runtime.outboxQueueReader);
}

function installGroupDurableDeadlines({ runtime, input }: Pick<StartGroupDeadlinesInput, 'runtime' | 'input'>): void {
    installDurableDeadline({
        typeId: AppOutboxType.ROOM_TIMELINE_DEADLINE,
        topicId: GROUP_TIMELINE_DEADLINE_TOPIC,
        outboxQueueReader: runtime.outboxQueueReader,
        database: input.database,
        retentionMs: input.appInboxFinishedRetentionMs,
        nowEpochMs: input.nowEpochMs,
        route: groupTimelineDeadlineRoute,
        decode: decodeGroupTimelineDeadline,
        enqueue: (deadline, traceId) =>
            runtime.groupStateInboxService.enqueueTimelineSettlement({
                command: toTimelineSettlementCommand(deadline),
                atEpochMs: input.nowEpochMs(),
                traceId
            })
    });
    installDurableDeadline({
        typeId: AppOutboxType.ROOM_GUEST_SEAT_DEADLINE,
        topicId: GROUP_GUEST_SEAT_DEADLINE_TOPIC,
        outboxQueueReader: runtime.outboxQueueReader,
        database: input.database,
        retentionMs: input.appInboxFinishedRetentionMs,
        nowEpochMs: input.nowEpochMs,
        route: groupGuestSeatDeadlineRoute,
        decode: decodeGroupGuestSeatDeadline,
        enqueue: (deadline, traceId) => runtime.groupStateInboxService.enqueueGuestSeatExpiry(deadline, traceId)
    });
}

function createRuntimeStateQueries(
    mutation: ApiV1MutationRuntime,
    timing: CreateApiV1RuntimeInput['timing']
): ApiStateSnapshotReadSelectors {
    return createApiStateSnapshotReadSelectors({
        clientDurable: mutation.clientsRepository,
        clientCache: mutation.clientSnapshotCache,
        groupDurable: mutation.groupCurrentSnapshotCache,
        groupCache: mutation.groupSnapshotCache
    }, timing);
}

/** Each lease relation pairs values with different owners, so the runtime that is built with them checks it once. */
function requireRuntimeLeaseRelations(input: CreateApiV1RuntimeInput): void {
    const reservationLeaseMs = input.resilience.inbox.reservationLeaseMs;
    const issues = [
        ...validateAppInboxAttemptDeadlineMargin(input.appInboxOptions, reservationLeaseMs),
        ...validateWsConnectionHolderRetirement({
            streamRetireAfterLapseMs: API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT.retireAfterLapseMs,
            reservationLeaseMs
        })
    ];
    if (issues.length > 0) {
        throw new Error(issues.map((issue) => issue.message).join('; '));
    }
}

interface StartGroupMaintenanceInput {
    readonly runtime: RallarMiddlewareRuntime;
    readonly mutation: ApiV1MutationRuntime;
    readonly input: CreateApiV1RuntimeInput;
}

/** Queue capabilities exist before maintenance starts; the runtime owns stopping and draining retention scans. */
function startGroupMaintenance({ runtime, mutation, input }: StartGroupMaintenanceInput): void {
    input.backgroundTasks.register(startPresenceExpiryReconciliation({
        runtime,
        timers: createDefaultBackgroundTimers(),
        nowEpochMs: input.nowEpochMs,
        intervalMs: DEFAULT_PRESENCE_EXPIRY_RECONCILIATION_INTERVAL_MSECS,
        onFailure: (error) => console.error('Presence expiry reconciliation failed:', error)
    }));
    input.backgroundTasks.register(startLostWsConnectionHolderReconciliation({
        records: createWsConnectionHolderRecordReader({
            repository: mutation.runtimeStateRepository,
            nowMs: input.nowEpochMs
        }),
        leases: createApiV1WsConnectionHolderLeases(input.database),
        ownHolderId: input.publisherStreamId,
        closes: runtime,
        timers: createDefaultBackgroundTimers(),
        intervalMs: DEFAULT_LOST_WS_CONNECTION_HOLDER_POLL_INTERVAL_MSECS,
        onAbsentHolder: (holderId) =>
            console.warn(
                'WebSocket connection holder has records and no lease; its sessions wait for expiry:',
                holderId
            ),
        onFailure: (error) => console.error('Lost WebSocket connection holder reconciliation failed:', error)
    }));
    input.backgroundTasks.register(startGroupRetentionReconciliation({
        repository: mutation.groupsRepository,
        enqueue: async (command) => {
            await runtime.groupStateInboxService.enqueueGroupRetention(command);
        },
        timers: createDefaultBackgroundTimers(),
        now: input.nowEpochMs,
        onFailure: (error) => console.error('Group retention reconciliation failed:', error),
        intervalMs: 60_000,
        pageSize: 100
    }));
    const stateEventRetention = createStateEventRetentionInboxService({
        runtime,
        mutation,
        limits: input.stateEventRetention,
        timing: input.timing
    });
    input.backgroundTasks.register(startStateEventRetention({
        enqueue: async (command) => {
            await stateEventRetention.enqueue(command);
        },
        timers: createDefaultBackgroundTimers(),
        now: input.nowEpochMs,
        onFailure: (error) => console.error('State event retention failed:', error),
        intervalMs: 60_000
    }));
}

/** The mutation runtime's stores and expiry workers start before middleware owns its queue. */
function startMutationInfrastructure(input: StartMutationInfrastructureInput): void {
    const { runtime, mutation, startupGeneration } = input;
    const { outboundReleaseTiming, capturedPolicyTiming } = createOutboundStoreTimings(runtime);
    configureServerWsQBoxALRuntimeStores(runtime.wsRuntimeName, {
        repository: mutation.runtimeStateRepository,
        outboundReleaseTiming,
        capturedPolicyTiming
    });
    runtime.backgroundTasks.register(startResourceInboxExpiryEviction({
        entries: mutation.resourceInboxRepository.maintenance,
        results: mutation.resourceInboxResultsRepository,
        timers: createDefaultBackgroundTimers(),
        intervalMs: RESOURCE_INBOX_EXPIRY_EVICTION_INTERVAL_MS,
        onFailure: (error) => console.error('Resource inbox expiry eviction failed:', error)
    }));
    startRuntimeStateExpiry({
        database: runtime.database,
        nowEpochMs: runtime.nowEpochMs,
        runtimeStateRepository: mutation.runtimeStateRepository,
        startupGeneration
    });
}

/** The outbound stage timings exist only when outbox stage timing is configured. */
function createOutboundStoreTimings(
    runtime: CreateApiV1RuntimeInput
): Pick<CreateDefaultPSqlALRuntimeStoresInput, 'outboundReleaseTiming' | 'capturedPolicyTiming'> {
    const outboundReleaseTiming = runtime.outboxStageTiming === undefined ? undefined : createRallarPSqlReleaseTiming({
        timing: runtime.outboxStageTiming,
        serviceId: runtime.serviceId,
        publisherId: runtime.queuePubSubPublisherId,
        processId: process.pid,
        processStartedAtEpochMs: performance.timeOrigin,
        transactionScope: 'root',
        readMonotonicMs: () => performance.now(),
        readEpochMs: runtime.nowEpochMs
    });
    const capturedPolicyTiming = runtime.outboxStageTiming === undefined
        ? undefined
        : createRallarALOutboundCapturedPolicyTiming({
            timing: runtime.outboxStageTiming,
            serviceId: runtime.serviceId,
            publisherId: runtime.queuePubSubPublisherId,
            processId: process.pid,
            processStartedAtEpochMs: performance.timeOrigin,
            readMonotonicMs: () => performance.now(),
            readEpochMs: runtime.nowEpochMs
        });
    return { outboundReleaseTiming, capturedPolicyTiming };
}

function createRuntimeTopology(
    input: CreateApiV1RuntimeInput,
    mutation: ApiV1MutationRuntime
): ApiV1RuntimeTopology {
    const replicaLinks = startApiReplicaLinks({
        settings: input.replicaLink,
        database: input.database,
        streamId: input.publisherStreamId,
        wallClockEpochMs: input.nowEpochMs,
        log: (line) => console.log(line)
    });
    input.backgroundTasks.register(replicaLinks.stop);
    const rtcTopology = createApiRtcTopologyRuntime({
        database: input.database,
        runtimeStateRepository: mutation.runtimeStateRepository,
        groupsRepository: mutation.groupsRepository,
        webSocketServer: mutation.webSocketServer,
        publisherStreamId: input.publisherStreamId,
        nowEpochMs: input.nowEpochMs,
        onCompactionFailure: (error) => {
            console.error('RTC topology delivery compaction failed:', error);
        },
        replay: input.topologyReplay,
        delivery: input.topologyDelivery,
        isDatabaseReachable: input.isDatabaseReachable,
        linkAddress: replicaLinks.advertisedAddress,
        streamRetirement: API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT,
        readHydrationIdentity: readAuthorisedWsConnectionIdentity
    });
    input.backgroundTasks.register(rtcTopology.stop);
    const linked = replicaLinks.followRegistration(rtcTopology.registered);
    const topology = createApiV1TopologyServices({
        pendingReplanReader: mutation.resourceInboxRepository.entries,
        pendingPresenceSummaryWorkReader: mutation.resourceInboxRepository.entries,
        runtimeStateRepository: mutation.runtimeStateRepository,
        groupStateRepository: mutation.groupsRepository,
        groupStateService: mutation.groupStateService,
        groupFormationRttMutation: mutation.groupFormationMetrics.rttMutation,
        topologyOutboxWritten: mutation.groupFormationMetrics.topologyOutboxWritten,
        topologyReplayMetrics: rtcTopology.topologyReplay,
        adminClientIds: input.adminClientIds,
        rtcTopologyOptions: input.rtcTopologyOptions,
        rttRefinementGateConfig: input.rttRefinementGateConfig,
        nowEpochMs: input.nowEpochMs,
        finishedRetentionMs: input.appInboxFinishedRetentionMs
    });
    return {
        rtcTopology,
        topology,
        replicaLinks,
        readiness: Promise.all([rtcTopology.readiness, linked]).then(() => undefined)
    };
}

function toMutationRuntimeInput(
    input: CreateApiV1RuntimeInput,
    appInboxCompletionNotices: AppInboxCompletionNoticeChannel | undefined
): CreateApiV1MutationRuntimeInput {
    return {
        appInboxCompletionNotices,
        database: input.database,
        serviceId: input.serviceId,
        wsOutboundAdmissionNamespace: toServerWsQBoxALOutboundAdmissionNamespace(input.wsRuntimeName),
        authCredentialSecret: input.authCredentialSecret,
        maxConcurrentPasswordDerivations: input.maxConcurrentPasswordDerivations,
        nowEpochMs: input.nowEpochMs,
        timing: input.timing,
        outboxStageTiming: input.outboxStageTiming,
        principalGroupListTiming: input.principalGroupListTiming,
        appInboxOptions: input.appInboxOptions,
        appInboxNewLaneConcurrency: input.appInboxNewLaneConcurrency,
        appInboxNewLaneHeldRows: input.appInboxNewLaneHeldRows,
        appInboxFinishedRetentionMs: input.appInboxFinishedRetentionMs,
        disconnectedSessionRetentionMs: input.disconnectedSessionRetentionMs,
        groupCapacity: input.groupCapacity,
        groupCurrentSnapshotCacheMaxEntries: input.groupCurrentSnapshotCacheMaxEntries,
        roomOwnedAppDataBindings: input.roomOwnedAppDataBindings,
        groupFormationRecomputeDebounceMs: input.groupFormationRecomputeDebounceMs,
        groupFormationRecomputeMaxWaitMs: input.groupFormationRecomputeMaxWaitMs,
        adminClientIds: input.adminClientIds,
        refusedClientIds: input.refusedClientIds,
        crdtPolicies: input.crdtPolicies,
        resilience: input.resilience
    };
}

function createSharedMiddleware(
    input: CreateSharedMiddlewareInput
): RallarMiddlewareRuntime {
    const { mutation, rtcTopology } = input;
    const { inboundStores } = input;
    // Beside other processes every message takes the shared store: another one proves an ACK against its admission there.
    const inboundVolatileStores = input.databasePubSubMode === 'postgres'
        ? undefined
        : createServerWsQBoxALVolatileInboundRuntimeStores(input.wsRuntimeName);
    const runtime = createRallarMiddleware({
        inbox: mutation.queueBox,
        outbox: mutation.queueBox,
        appInboxDequeueOptions: mutation.appInboxDequeueOptions,
        ...createMiddlewareTimingOptions(input),
        webSocketServer: mutation.webSocketServer,
        ...createWsDeliveryAuthority(input),
        wsRuntimeName: input.wsRuntimeName,
        inboundStores,
        inboundVolatileStores,
        outboundStores: resolveServerWsQBoxALOutboundRuntimeStores(input.wsRuntimeName),
        receiptRecordStores: createServerWsQBoxALReceiptRecordStores(
            input.wsRuntimeName,
            mutation.runtimeStateRepository
        ),
        ...createWsDeliveryObservers(input),
        ...createMiddlewareInboxServiceFactories(input),
        resilience: mutation.resilience,
        clientsRepository: mutation.clientsRepository,
        groupsRepository: mutation.groupsRepository,
        rtcTopologyPublicationRepository: rtcTopology.publicationRepository,
        rtcTopologyExecutionRepository: rtcTopology.executionRepository,
        rtcTopologyDelivery: rtcTopology.topologyDelivery,
        rtcTopologyReplay: rtcTopology.topologyReplay,
        queuePubSubBridge: createApiV1QueuePubSubBridge(input),
        liveWsNoticeSubscriber: createApiV1LiveWsNoticeSubscriber(input),
        appInboxCompletionNotices: input.appInboxCompletionNotices,
        readiness: input.readiness,
        healthFailure: rtcTopology.healthFailure
    });
    rtcTopology.topologyReplay.attach({ wsQueueBoxServerService: runtime.wsQBoxServerService });
    return runtime;
}

/** The WS lane reports delivery, outbound work, settlements, receipts, capacity and parked losses to these owners. */
function createWsDeliveryObservers(
    input: CreateSharedMiddlewareInput
): Pick<
    CreateRallarMiddlewareOptions,
    | 'wsDeliveryDiagnostics'
    | 'wsOutboundDiagnostics'
    | 'wsOutboundSettlements'
    | 'wsReceiptObserver'
    | 'wsReceiptLosses'
    | 'wsCapacityCounts'
    | 'wsParkLosses'
> {
    return {
        wsDeliveryDiagnostics: input.mutation.groupFormationMetrics.wsDelivery,
        wsOutboundDiagnostics: input.mutation.groupFormationMetrics.outboundWork,
        wsOutboundSettlements: input.almReceiptDiagnostics.settlements,
        wsReceiptObserver: input.wsReceiptObserver,
        wsReceiptLosses: input.almReceiptLosses,
        wsCapacityCounts: input.almCapacityCounts,
        wsParkLosses: input.almParkLosses
    };
}

function createMiddlewareInboxServiceFactories(
    input: CreateSharedMiddlewareInput
): Pick<
    CreateRallarMiddlewareOptions,
    | 'createGroupStateInboxService'
    | 'createTopologyInboxService'
    | 'createRtcRttInboxService'
    | 'createAppClientInboxService'
    | 'createAppAuthInboxService'
    | 'createAppAdminInboxService'
    | 'createAppCrdtInboxService'
> {
    const { mutation } = input;
    return {
        createGroupStateInboxService: mutation.createGroupStateInboxService,
        createTopologyInboxService: ({ inboxQueueReader, wakeQueueEngine }) =>
            createTopologyInboxService(input, inboxQueueReader, wakeQueueEngine),
        createRtcRttInboxService: ({ inboxQueueReader, wakeQueueEngine }) =>
            createRtcRttInboxService(input, inboxQueueReader, wakeQueueEngine),
        createAppClientInboxService: mutation.createAppClientInboxService,
        createAppAuthInboxService: mutation.createAppAuthInboxService,
        createAppAdminInboxService: mutation.createAppAdminInboxService,
        createAppCrdtInboxService: mutation.createAppCrdtInboxService
    };
}

/** The final WS boundary rechecks producer provenance and the current recipient authority. */
function createWsDeliveryAuthority(
    input: CreateSharedMiddlewareInput
):
    & Pick<
        CreateRallarMiddlewareOptions,
        | 'readAuthenticatedConnectionScope'
        | 'readWsOutboxProducerProvenance'
        | 'findGroupSnapshotByRef'
        | 'findClientSnapshotByRef'
        | 'grantedTopics'
        | 'capturedRecipientEligibilityFilters'
    >
    & Required<Pick<CreateRallarMiddlewareOptions, 'readCurrentGroupSnapshot'>> {
    const { mutation } = input;
    const principalSessionReader: PrincipalSessionReader = {
        readClientSnapshot: async (principalRef) =>
            (await mutation.clientsRepository.readPrincipalSnapshot(principalRef))?.snapshot,
        nowEpochMs: input.nowEpochMs
    };
    const wsOutboxProvenance = new WsOutboxProvenanceReader({
        repository: mutation.runtimeStateRepository,
        nowMs: input.nowEpochMs,
        readPrincipalSessionIds: (ref) => readPrincipalSessionIds(ref, principalSessionReader)
    });
    return {
        readAuthenticatedConnectionScope: readAuthorisedWsConnectionEligibility,
        readWsOutboxProducerProvenance: (message, entry) => wsOutboxProvenance.readProducerProvenance(message, entry),
        findGroupSnapshotByRef: (ref) => mutation.groupSnapshotCache.findByRef(ref),
        readCurrentGroupSnapshot: (ref) => mutation.groupStateService.readCurrentSnapshot(ref),
        findClientSnapshotByRef: (ref) => findCurrentClientSnapshot(mutation.clientSnapshotCache, ref),
        grantedTopics: input.grantedTopics,
        capturedRecipientEligibilityFilters: createCapturedRecipientEligibilityFilters(input)
    };
}

function createCapturedRecipientEligibilityFilters(
    input: CreateSharedMiddlewareInput
): CreateRallarMiddlewareOptions['capturedRecipientEligibilityFilters'] {
    const { mutation } = input;
    return createApiV1CapturedRecipientEligibilityFilters({
        socketServer: mutation.webSocketServer,
        grantedTopics: input.grantedTopics,
        serverPeerId: input.wsRuntimeName,
        readPublicationAuthority: (ref, topicId) =>
            mutation.groupStateService.readCurrentPublicationAuthority(ref, topicId),
        readPrincipalSessions: (ref) =>
            readPrincipalSessions(ref, {
                findPrincipal: (principalRef) => mutation.clientsRepository.findPrincipal(principalRef),
                listSessionsForPrincipal: (principalRef) =>
                    mutation.clientsRepository.listSessionsForPrincipal(principalRef),
                nowEpochMs: input.nowEpochMs
            }),
        nowEpochMs: input.nowEpochMs
    });
}

/** Composes the independently gated inbox and outbound dequeue process timings. */
function createMiddlewareTimingOptions(
    input: CreateSharedMiddlewareInput
): Pick<CreateRallarMiddlewareOptions, 'appInboxDequeuePassTiming' | 'wsDequeueTiming'> {
    return {
        appInboxDequeuePassTiming: normalizeAppInboxOptions(input.mutation.appInboxOptions).phaseTiming
            ? { database: input.mutation.database, serviceId: input.mutation.serviceId, sink: input.timing }
            : undefined,
        wsDequeueTiming: input.outboxStageTiming === undefined ? undefined : createRallarALOutboundDequeueTiming({
            timing: input.outboxStageTiming,
            serviceId: input.mutation.serviceId,
            publisherId: input.queuePubSubPublisherId
        })
    };
}

/** No volatile budget: the server sends nothing of its own on this lane, and an arrival is never refused. */
function createServerWsQBoxALVolatileInboundRuntimeStores(wsRuntimeName: string): ALVolatileInboundRuntimeStores {
    return createVolatileALInboundRuntimeStores(
        { namespace: `${toServerWsQBoxALRuntimeStoreId(wsRuntimeName)}:volatile` },
        undefined
    );
}

function createApiV1QueuePubSubBridge(
    input: CreateSharedMiddlewareInput
): CreateRallarMiddlewareOptions['queuePubSubBridge'] {
    return createApiRtcTopologyQueuePubSubBridge({
        mode: input.databasePubSubMode,
        notification: input.databaseNotification,
        localBus: input.queuePubSubLocalBus,
        channel: input.queuePubSubChannel,
        publisherId: input.queuePubSubPublisherId,
        timing: input.outboxStageTiming,
        wakeReplay: () => input.rtcTopology.topologyReplay.wake('notification')
    });
}

function createTopologyInboxService(
    input: CreateSharedMiddlewareInput,
    inboxQueueReader: InboxQueueReader,
    wakeQueueEngine: () => void
): TopologyInboxService {
    const { mutation, topology } = input;
    return new TopologyInboxService({
        inboxQueueReader,
        resourceInboxRepository: mutation.resourceInboxRepository.entries,
        resourceInboxResultsRepository: mutation.resourceInboxResultsRepository,
        database: mutation.database,
        groupStateService: mutation.groupStateService,
        mutationOwners: topology.topologyMutationOwners
    }, {
        serviceId: mutation.serviceId,
        finishedRetentionMs: mutation.appInboxFinishedRetentionMs,
        timing: input.timing,
        options: mutation.appInboxOptions,
        wakeOwningQueue: wakeQueueEngine
    });
}

function createRtcRttInboxService(
    input: CreateSharedMiddlewareInput,
    inboxQueueReader: InboxQueueReader,
    wakeQueueEngine: () => void
): RtcRttInboxService {
    const { mutation, topology } = input;
    return new RtcRttInboxService({
        inboxQueueReader,
        resourceInboxRepository: mutation.resourceInboxRepository.entries,
        resourceInboxResultsRepository: mutation.resourceInboxResultsRepository,
        database: mutation.database,
        groupStateService: mutation.groupStateService,
        mutationDependencies: topology.rtcRttMutationDependencies
    }, {
        serviceId: mutation.serviceId,
        finishedRetentionMs: mutation.appInboxFinishedRetentionMs,
        timing: input.timing,
        options: mutation.appInboxOptions,
        wakeOwningQueue: wakeQueueEngine
    });
}

function createApiV1LiveWsNoticeSubscriber(
    input: CreateSharedMiddlewareInput
): CreateRallarMiddlewareOptions['liveWsNoticeSubscriber'] {
    if (input.databasePubSubMode === 'disabled') {
        return undefined;
    }
    const transport = createApiV1LiveWsNoticeTransport({
        mode: input.databasePubSubMode,
        publisherId: input.queuePubSubPublisherId,
        notification: input.databaseNotification,
        localBus: input.queuePubSubLocalBus,
        nowMs: input.nowEpochMs
    });
    input.backgroundTasks.register(() => transport.stop());
    return {
        transport,
        channel: API_V1_LIVE_WS_NOTICE_CHANNEL,
        publisherId: input.queuePubSubPublisherId,
        nowMs: input.nowEpochMs,
        filterEligibleRecipientSessionIds: (candidateSessionIds, notice) =>
            filterEligibleLiveWsSessionIds({
                socketServer: input.mutation.webSocketServer,
                candidateSessionIds,
                notice,
                nowMs: input.nowEpochMs(),
                decideDelivery: input.sessionRoutes.decideDelivery
            })
    };
}

function startRuntimeStateExpiry(input: StartRuntimeStateExpiryInput): void {
    const rtcRttRepository = new RtcRttRepository(input.runtimeStateRepository, {
        now: input.nowEpochMs
    });
    void runRuntimeStateExpiryStartupBarrier({
        initialiseRtcRttReceiptFamilyCleanup: async () => {
            await input.startupGeneration.startRtcRttReceiptFamilyCleanup(() =>
                initRtcRttReceiptFamilyCleanup(rtcRttRepository, {
                    onError: logRtcRttReceiptCleanupFailure
                })
            );
        },
        isCurrentGeneration: input.startupGeneration.isCurrent,
        onDetachedRuntimeStateExpiryEvictionFailure: (error) => {
            console.error('Protected generic runtime-state expiry eviction failed:', error);
        },
        initialiseRuntimeStateExpiryEviction: () =>
            input.startupGeneration.startRuntimeStateExpiryEviction(() =>
                new RuntimeStateExpiryWorker({
                    repository: new PSqlRuntimeStateRepository(input.database),
                    excludedNamespaces: [...RTC_RTT_PROTECTED_RUNTIME_STATE_NAMESPACES, GROUPS_NAMESPACE]
                })
            )
    }).catch((error) =>
        console.error(
            'Failed to initialise runtime state expiry eviction:',
            error
        )
    );
}

function logRtcRttReceiptCleanupFailure(error: Error): void {
    console.error('RTC RTT receipt family cleanup failed:', error);
}

interface StartGroupDeadlinesInput {
    readonly appInbox: ApiV1Runtime['appInbox'];
    readonly runtime: RallarMiddlewareRuntime;
    readonly mutation: ApiV1MutationRuntime;
    readonly input: CreateApiV1RuntimeInput;
}

function startSessionDeadlines({ appInbox, runtime, mutation, input }: StartGroupDeadlinesInput): void {
    const service = new GroupSessionDeadlineService({
        appInbox,
        groups: mutation.groupsRepository,
        runtime: mutation.runtimeStateRepository,
        nowEpochMs: input.nowEpochMs,
        serviceId: input.serviceId,
        retentionMs: input.appInboxFinishedRetentionMs
    });
    installGroupSessionDeadline({
        outboxQueueReader: runtime.outboxQueueReader,
        nowEpochMs: input.nowEpochMs,
        enqueue: async (command, traceId) => {
            if (command.kind === 'seat-settlement') {
                return await runtime.groupStateInboxService.enqueueSessionSeatSettlement({
                    command: toSessionSeatSettlement(command),
                    atEpochMs: input.nowEpochMs(),
                    traceId
                });
            }
            const admitted = await service.wake.enqueue({ command, traceId });
            if (admitted.left !== undefined) {
                throw new Error(admitted.left.message);
            }
        }
    });
}

function createViewWatchService(
    appInbox: ApiV1Runtime['appInbox'],
    mutation: ApiV1MutationRuntime,
    nowEpochMs: () => number
): ViewWatchService {
    return new ViewWatchService({
        appInbox,
        repository: new ViewWatchRepository(mutation.runtimeStateRepository),
        clients: mutation.clientsRepository,
        authorizers: {
            'session-preview': new GroupSessionViewWatch(mutation.groupsRepository),
            tournament: new TournamentViewWatch(mutation.runtimeStateRepository)
        },
        nowEpochMs
    });
}
