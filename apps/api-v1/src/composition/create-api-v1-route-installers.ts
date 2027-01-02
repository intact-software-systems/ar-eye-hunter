import { availableGuestSnapshot } from '@shared-server/http/available-guest-snapshot.ts';
import { requireGuestOrAccountSession } from '@shared-server/http/room-guest-request.ts';
import { toUnmappedRouteErrorResponse } from '@shared-server/http/to-unmapped-route-error-response.ts';
import type { ReadAdminRoomTopologyPlans } from '@shared-server/rallar-system/admin-operations/rooms/read-admin-room-topology-plans.ts';
import type { ReadAdminRoomTopologyWork } from '@shared-server/rallar-system/admin-operations/rooms/read-admin-room-topology-work.ts';
import type { Hono } from 'hono';
import { upgradeWebSocket } from 'hono/bun';
import type { GroupStateRouteDependencies } from '../group-state/group-state-route-contracts.ts';
import { registerGuestBookingWatch } from '../group-state/guests/register-guest-booking-watch.ts';
import {
    registerGroupSeriesRoutes,
    type SeriesRouteDependencies
} from '../group-state/register-group-series-routes.ts';
import { registerEventGuestTransferRoutes } from '../room-events/register-event-guest-transfer-routes.ts';
import { registerRoomEventRoutes, type RoomEventRouteDependencies } from '../room-events/register-room-event-routes.ts';
import { registerRoomLobbyReadRoute } from '../room-lobbies/register-room-lobby-read-route.ts';
import {
    registerRoomMoveListRoutes,
    type RoomMoveListRouteDependencies
} from '../room-move-lists/register-room-move-list-routes.ts';
import {
    registerRoomViewingRoutes,
    type RoomViewingRouteDependencies
} from '../room-viewing/register-room-viewing-routes.ts';
import {
    registerRoomViewingWatch,
    type RoomViewingWatchDependencies
} from '../room-viewing/register-room-viewing-watch.ts';
import {
    registerTournamentRoutes,
    type TournamentRouteDependencies
} from '../tournaments/register-tournament-routes.ts';
import { registerViewWatchRoutes, type ViewWatchRouteDependencies } from '../view-watch/register-view-watch-routes.ts';

import { readGroupGraphDiagnostic, readScopedGlobalGraphDiagnostic } from '@shared-graph/graph-diagnostics-service.ts';
import type { AdminOperationUseCases } from '@shared-server/rallar-system/admin-operations/admin-operation-use-cases.ts';
import type { ReadAdminRoomDirectory } from '@shared-server/rallar-system/admin-operations/rooms/read-admin-room-directory.ts';
import type { AdminSupportUseCases } from '@shared-server/rallar-system/admin-support/admin-support-contracts.ts';
import type { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import type { PersistedAuthSession } from '@shared-server/rallar-system/auth/persistence/persisted-auth-session.ts';
import type { PersistedWebSocketTicket } from '@shared-server/rallar-system/auth/persistence/persisted-auth-ticket.ts';
import type { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import type { RallarCrdtAdminReadRepository } from '@shared/crdt/mod.ts';
import { closeLoggedOutSessionSocket } from '@shared/services/ws-queue-box-server/ws-queue-box-server-live-delivery.ts';

import {
    registerAdminAccountRemovalRoute,
    type AdminAccountRemovalRouteDependencies
} from '../admin-operations/register-admin-account-removal-route.ts';
import {
    registerAdminAccountRoutes,
    type AdminAccountRouteDependencies
} from '../admin-operations/register-admin-account-routes.ts';
import { registerAdminOperationsRoutes } from '../admin-operations/register-admin-operations-routes.ts';
import {
    registerAdminRoomCloseRoute,
    type AdminRoomCloseRouteDependencies
} from '../admin-operations/register-admin-room-close-route.ts';
import { registerAdminRoomRoutes } from '../admin-operations/register-admin-room-routes.ts';
import type {
    ApiV1GroupAdmissionConfiguration,
    ApiV1GroupConfiguration,
    ApiV1IceConfiguration,
    ApiV1OperatorTokenConfiguration
} from '../configuration/api-v1-configuration.ts';
import {
    createApiCrdtDocumentReadAuthorizer,
    type ApiCrdtDocumentReadAuthorizer
} from '../crdt/create-api-crdt-document-read-authorizer.ts';
import type { CrdtAdminMutations } from '../crdt/create-crdt-admin-mutations.ts';
import * as crdtAdminRoutes from '../crdt/register-crdt-admin-routes.ts';
import { registerFriendsRoutes, type FriendsRouteDependencies } from '../friends/register-friends-routes.ts';
import {
    registerMatchmakingRoutes,
    type MatchmakingRouteDependencies
} from '../matchmaking/register-matchmaking-routes.ts';
import { registerNearbyAdmissions, type NearbyAdmissionRoutes } from '../nearby/register-nearby-admissions.ts';
import { registerNearbyRoutes } from '../nearby/register-nearby-routes.ts';
import { registerPartyRoutes, type PartyRouteDependencies } from '../parties/register-party-routes.ts';
import {
    registerEventInvitationRoutes,
    type EventInvitationRoutes
} from '../room-events/register-event-invitation-routes.ts';
import * as adminSupportRoutes from '../routes/admin-support-routes.ts';
import {
    registerAuthPasswordRoutes,
    type AuthPasswordRouteDependencies
} from '../routes/auth/register-auth-password-routes.ts';
import * as configRoutes from '../routes/config-route.ts';
import * as graphTopologyRoutes from '../routes/graph-topology-routes.ts';
import * as iceRoutes from '../routes/ice-route.ts';
import * as spaStatisticsRoutes from '../routes/spa-statistics-routes.ts';
import {
    createStateSnapshotReadRouteRegistrars,
    type ApiV1StateSnapshotRoutePolicy,
    type ApiV1StateSnapshotRouteRuntime
} from '../routes/state-snapshot-read/create-state-snapshot-read-route-registrars.ts';
import * as swaggerRoutes from '../routes/swagger-routes.ts';
import * as wsRoutes from '../routes/ws-routes.ts';
import { requireApiAuthSession } from '../services/request-auth-service.ts';
import type { ApiV1Runtime } from './api-v1-runtime.ts';
import type { ApiV1TopologyServices } from './create-api-v1-topology-services.ts';

export interface ApiV1RouteAuthRequest {
    readonly header: (name: string) => string | undefined;
}

export interface ApiV1RouteInstallerRuntime extends ApiV1StateSnapshotRouteRuntime {
    /** The viewers outside the rooms that this process serves. */
    readonly roomViewAudience: RoomViewingWatchDependencies['audience'];
    readonly viewWatches: { readonly mutate: ViewWatchRouteDependencies['mutation']; };
    readonly wsQBoxServerService: Pick<ApiV1Runtime['wsQBoxServerService'], 'socket' | 'sessionViewObservers'>;
    readonly rtcTopologyDelivery: Pick<ApiV1Runtime['rtcTopologyDelivery'], 'publisherStreamId'>;
    readonly sessionRoutes: wsRoutes.RegisterWsRoutesInput['sessionRoutes'];
    /** Resolves once the process holds the liveness lease its connects name. */
    readonly readiness: ApiV1Runtime['readiness'];
    readonly appAuthInboxService:
        & configRoutes.ConfigRouteDependencies['appAuthInbox']
        & AdminAccountRouteDependencies['accounts']
        & AuthPasswordRouteDependencies['accounts'];
    readonly groupStateInboxService:
        & ApiV1StateSnapshotRouteRuntime['groupStateInboxService']
        & AdminRoomCloseRouteDependencies['rooms'];
    readonly passwordDerivationAdmission: AuthPasswordDerivationAdmission;
    readonly appClientInboxService: Pick<
        ApiV1Runtime['appClientInboxService'],
        | 'writeAuthorisedWsClientConnect'
        | 'enqueueAuthorisedWsClientDisconnect'
        | 'enqueueAuthorisedWsClientConnectAbandon'
        | 'writeAuthenticatedEntryUntilCompletion'
    >;
    readonly topologyInboxService: Pick<
        ApiV1Runtime['topologyInboxService'],
        | 'writeAuthenticatedEntryUntilCompletion'
        | 'writeAuthenticatedEntryUntilCompletionResult'
        | 'writeAuthenticatedHttpEntryUntilCompletionResult'
    >;
    readonly groupsRepository: Pick<ApiV1Runtime['groupsRepository'], 'readSnapshot'>;
    readonly clientsRepository: Pick<ApiV1Runtime['clientsRepository'], 'readSnapshot'>;
    readonly rtcTopologyExecutionRepository: Pick<
        ApiV1Runtime['rtcTopologyExecutionRepository'],
        'readTopologyReshapeGate'
    >;
}

export interface ApiV1RouteInstallerTopology {
    readonly topologyQuery: graphTopologyRoutes.GraphTopologyRouteQuery;
    readonly topologyPlanning: graphTopologyRoutes.GraphTopologyRoutePlanning;
    readonly adminClientIds: readonly string[];
    readonly groupStateRepository:
        & Pick<
            ApiV1TopologyServices['groupStateRepository'],
            'findLobbyCommitmentEntry' | 'readLobbyOccupancy' | 'isTemporaryGroupAvailable' | 'findGroupCheckpointEntry'
        >
        & Readonly<{
            readLifecyclePolicy: graphTopologyRoutes.GraphTopologyRouteDependencies['readLifecyclePolicy'];
        }>;
    readonly readPlannedLayoutFingerprint:
        graphTopologyRoutes.GraphTopologyRouteDependencies['readPlannedLayoutFingerprint'];
    readonly readPendingPresenceSummaryWorkCount:
        graphTopologyRoutes.GraphTopologyRouteDependencies['readPendingPresenceSummaryWorkCount'];
}

export interface ApiV1RouteInstallerAdminServices {
    readonly rooms: Pick<ReadAdminRoomDirectory, 'read'>;
    readonly topologyWork: Pick<ReadAdminRoomTopologyWork, 'read'>;
    readonly topologyPlans: Pick<ReadAdminRoomTopologyPlans, 'read'>;
    readonly operations: AdminOperationUseCases;
    readonly support: AdminSupportUseCases;
    readonly statistics: spaStatisticsRoutes.SpaStatisticsRouteService;
}

export interface CreateApiV1RouteInstallersInput<
    Runtime extends ApiV1RouteInstallerRuntime = ApiV1Runtime,
    Topology extends ApiV1RouteInstallerTopology = ApiV1TopologyServices,
> {
    readonly runtime: Runtime;
    readonly topology: Topology;
    readonly admin: ApiV1RouteInstallerAdminServices;
    readonly crdtLogRepository: RallarCrdtAdminReadRepository;
    readonly crdtMutations: CrdtAdminMutations;
    readonly friends: Omit<FriendsRouteDependencies, 'requireSession'>;
    readonly matchmaking: Omit<MatchmakingRouteDependencies, 'requireSession'>;
    readonly series: SeriesRouteDependencies['series'];
    readonly roomEvents:
        & RoomEventRouteDependencies['events']
        & Pick<
            import('@shared-server/rallar-system/room-events/temporary-event-service.ts').TemporaryEventService,
            'guestTransferred'
        >
        & { readonly createGuest: GroupStateRouteDependencies['createGuestEvent']; };
    readonly tournaments: Omit<TournamentRouteDependencies, 'requireSession'>;
    readonly nearby: NearbyAdmissionRoutes | null;
    readonly eventInvitations: Omit<EventInvitationRoutes, 'requireSession'> | null;
    readonly parties: Omit<PartyRouteDependencies, 'requireSession'>;
    readonly roomMoveLists: Pick<RoomMoveListRouteDependencies, 'change' | 'moveLists' | 'turnAlerts'>;
    readonly roomViewing: RoomViewingRouteDependencies['viewing'];
    readonly accountRemoval: AdminAccountRemovalRouteDependencies['removal'];
    readonly authUserRepository: AuthUserRepository;
    readonly authentication: configRoutes.ConfigRouteDependencies['authentication'];
    readonly operatorToken: ApiV1OperatorTokenConfiguration;
    readonly publicConfiguration: configRoutes.ConfigRouteDependencies['publicConfiguration'];
    readonly build: configRoutes.ConfigRouteDependencies['build'];
    readonly ice: ApiV1IceConfiguration;
    readonly guestTransferWindowMsByApplication: ApiV1GroupConfiguration['guestTransferWindowMsByApplication'];
    readonly guestBookingByApplication: ApiV1GroupConfiguration['guestBookingByApplication'];
    readonly guestEventPolicies: ApiV1GroupConfiguration['guestEventPoliciesByApplication'];
    readonly temporaryRoomPolicies: ApiV1GroupConfiguration['temporaryRoomPoliciesByApplication'];
    readonly groupAdmission: ApiV1GroupAdmissionConfiguration;
    readonly groupDefaultMaxMembers: number | null;
    readonly strictReadAuthorization: boolean;
    readonly stateEventRetention: ApiV1StateSnapshotRoutePolicy['stateEventRetention'];
    readonly nowEpochMs: () => number;
    readonly createTokenId: () => string;
}

export interface ApiV1RouteInstallers {
    readonly webSocket: (app: Hono) => void;
    readonly rest: readonly ((app: Hono, ws: Pick<RallarServerWsRouter, 'getTopicPolicy'>) => void)[];
}

export interface ApiV1RouteInstallerOperations<Runtime extends ApiV1RouteInstallerRuntime> {
    readonly requireApiAuthSession: (
        request: ApiV1RouteAuthRequest,
        repository: Runtime['authSessionRepository']
    ) => Promise<IssuedAuthSession>;
    readonly readWsConnectTicket: (
        ticketDigest: string,
        repository: Runtime['authSessionRepository']
    ) => Promise<PersistedWebSocketTicket | undefined>;
    readonly readWsConnectSession: (
        sessionId: string,
        repository: Runtime['authSessionRepository']
    ) => Promise<PersistedAuthSession | undefined>;
    readonly upgradeWebSocket: wsRoutes.RegisterWsRoutesInput['upgradeWebSocket'];
}

interface ApiV1RouteConstruction<
    Runtime extends ApiV1RouteInstallerRuntime,
    Topology extends ApiV1RouteInstallerTopology,
> {
    readonly input: CreateApiV1RouteInstallersInput<Runtime, Topology>;
    readonly operations: ApiV1RouteInstallerOperations<Runtime>;
    readonly requireSession: (
        request: ApiV1RouteAuthRequest
    ) => Promise<IssuedAuthSession>;
    readonly readGuestRoom: NonNullable<wsRoutes.RegisterWsRoutesInput['readGuestRoom']>;
    readonly snapshots: ReturnType<typeof createStateSnapshotReadRouteRegistrars>;
    readonly authorizeCrdtDocumentRead: ApiCrdtDocumentReadAuthorizer;
}

export function createApiV1RouteInstallers(
    input: CreateApiV1RouteInstallersInput
): ApiV1RouteInstallers {
    return constructApiV1RouteInstallers<ApiV1Runtime, ApiV1TopologyServices>(
        input,
        PRODUCTION_OPERATIONS
    );
}

export function constructApiV1RouteInstallers<
    Runtime extends ApiV1RouteInstallerRuntime,
    Topology extends ApiV1RouteInstallerTopology,
>(
    input: CreateApiV1RouteInstallersInput<Runtime, Topology>,
    operations: ApiV1RouteInstallerOperations<Runtime>
): ApiV1RouteInstallers {
    const construction = createApiV1RouteConstruction(input, operations);
    function installApiV1RestRoutes(app: Hono, ws: Pick<RallarServerWsRouter, 'getTopicPolicy'>): void {
        // The handler belongs to the application, so it answers for the WebSocket route as well.
        app.onError(toUnmappedRouteErrorResponse);
        registerApiV1StateRoutes(app, construction, ws);
        registerViewWatchRoutes(app, {
            mutation: input.runtime.viewWatches.mutate,
            requireSession: construction.requireSession
        });
        registerFriendsRoutes(app, { ...input.friends, requireSession: construction.requireSession });
        registerRoomLobbyReadRoute(app, {
            requireSession: construction.requireSession,
            read: async (scope, principalId) => {
                const entry = await input.topology.groupStateRepository.findLobbyCommitmentEntry(scope, principalId);
                return entry?.value ?? { scope, principalId, seat: null };
            }
        });
        registerMatchmakingRoutes(app, { ...input.matchmaking, requireSession: construction.requireSession });
        registerApiV1RoomEventRoutes(app, construction);
        const roomPlayerRequests = {
            readRoom: construction.readGuestRoom,
            requireSession: construction.requireSession,
            nowEpochMs: input.nowEpochMs
        };
        registerRoomMoveListRoutes(app, { ...input.roomMoveLists, ...roomPlayerRequests });
        registerRoomViewingRoutes(app, { viewing: input.roomViewing, ...roomPlayerRequests });
        if (input.eventInvitations) {
            registerEventInvitationRoutes(app, {
                ...input.eventInvitations,
                requireSession: construction.requireSession
            });
        }
        registerTournamentRoutes(app, { ...input.tournaments, requireSession: construction.requireSession });
        if (input.nearby) {
            registerNearbyRoutes(app, input.nearby);
            registerNearbyAdmissions(app, input.nearby);
        }
        registerPartyRoutes(app, { ...input.parties, requireSession: construction.requireSession });
        registerApiV1AdministrationRoutes(app, construction);
    }
    return {
        webSocket: createApiV1WsRouteInstaller(construction),
        rest: [installApiV1RestRoutes]
    };
}

function registerApiV1RoomEventRoutes<
    Runtime extends ApiV1RouteInstallerRuntime,
    Topology extends ApiV1RouteInstallerTopology,
>(app: Hono, construction: ApiV1RouteConstruction<Runtime, Topology>): void {
    const { input } = construction;
    registerEventGuestTransferRoutes(app, {
        events: input.roomEvents,
        readRoom: construction.readGuestRoom,
        nowEpochMs: input.nowEpochMs,
        groupAdmissionQuota: construction.snapshots.groupAdmissionQuota,
        guestTransferWindowMsByApplication: input.guestTransferWindowMsByApplication
    });
    registerGroupSeriesRoutes(app, {
        series: input.series,
        guestBookingByApplication: input.guestBookingByApplication,
        requireSession: construction.requireSession,
        nowEpochMs: input.nowEpochMs,
        readRoom: construction.readGuestRoom
    });
    registerRoomEventRoutes(app, {
        events: input.roomEvents,
        requireSession: construction.requireSession,
        nowEpochMs: input.nowEpochMs,
        readRoom: construction.readGuestRoom
    });
}

interface ApiV1RouteConstructionInput<
    Runtime extends ApiV1RouteInstallerRuntime,
    Topology extends ApiV1RouteInstallerTopology,
> {
    readonly input: CreateApiV1RouteInstallersInput<Runtime, Topology>;
    readonly operations: ApiV1RouteInstallerOperations<Runtime>;
}

function createApiV1RouteConstruction<
    Runtime extends ApiV1RouteInstallerRuntime,
    Topology extends ApiV1RouteInstallerTopology,
>(
    input: CreateApiV1RouteInstallersInput<Runtime, Topology>,
    operations: ApiV1RouteInstallerOperations<Runtime>
): ApiV1RouteConstruction<Runtime, Topology> {
    const { runtime } = input;
    const requireSession = (request: ApiV1RouteAuthRequest) =>
        operations.requireApiAuthSession(request, runtime.authSessionRepository);
    const snapshots = createApiV1SnapshotReadRouteRegistrars({ input, operations });
    const authorizeCrdtDocumentRead = createApiCrdtDocumentReadAuthorizer({
        readGroupSnapshot: (ref) => runtime.groupsRepository.readSnapshot(ref),
        readClientSnapshot: (ref) => runtime.clientsRepository.readSnapshot(ref),
        nowEpochMs: input.nowEpochMs
    });
    return {
        input,
        operations,
        requireSession,
        readGuestRoom: async (ref) =>
            availableGuestSnapshot(
                await runtime.groupStateService.readCurrentSnapshot(ref),
                input.nowEpochMs(),
                (group, now) => input.topology.groupStateRepository.isTemporaryGroupAvailable(group, now)
            ),
        snapshots,
        authorizeCrdtDocumentRead
    };
}

function createApiV1SnapshotReadRouteRegistrars<
    Runtime extends ApiV1RouteInstallerRuntime,
    Topology extends ApiV1RouteInstallerTopology,
>(
    { input, operations }: ApiV1RouteConstructionInput<Runtime, Topology>
): ReturnType<typeof createStateSnapshotReadRouteRegistrars> {
    return createStateSnapshotReadRouteRegistrars(input.runtime, {
        createGuestEvent: input.roomEvents.createGuest,
        isTemporaryGroupAvailable: (group, now) =>
            input.topology.groupStateRepository.isTemporaryGroupAvailable(group, now),
        readLobbyOccupancy: (rooms, now) => input.topology.groupStateRepository.readLobbyOccupancy(rooms, now),
        findGroupCheckpointEntry: (ref) => input.topology.groupStateRepository.findGroupCheckpointEntry(ref),
        requireApiAuthSession: operations.requireApiAuthSession
    }, {
        guestTransferWindowMsByApplication: input.guestTransferWindowMsByApplication,
        guestBookingByApplication: input.guestBookingByApplication,
        guestEventPolicies: input.guestEventPolicies,
        temporaryRoomPolicies: input.temporaryRoomPolicies,
        groupAdmission: input.groupAdmission,
        strictReadAuthorization: input.strictReadAuthorization,
        groupDefaultMaxMembers: input.groupDefaultMaxMembers,
        stateEventRetention: input.stateEventRetention,
        nowEpochMs: input.nowEpochMs
    });
}

function createApiV1WsRouteInstaller<
    Runtime extends ApiV1RouteInstallerRuntime,
    Topology extends ApiV1RouteInstallerTopology,
>(
    construction: ApiV1RouteConstruction<Runtime, Topology>
): (app: Hono) => void {
    const { input, operations } = construction;
    return (app) => {
        registerGuestBookingWatch(app, {
            applications: input.guestBookingByApplication,
            directory: input.runtime.groupStateService.sessionDirectory,
            observers: input.runtime.wsQBoxServerService.sessionViewObservers,
            upgrade: operations.upgradeWebSocket
        });
        registerRoomViewingWatch(app, {
            audience: input.runtime.roomViewAudience,
            upgrade: operations.upgradeWebSocket
        });
        wsRoutes.registerWsRoutes(app, {
            serverPeerId: input.publicConfiguration.clockPeerId ?? input.publicConfiguration.serverPeerId,
            build: input.build,
            holderId: input.runtime.rtcTopologyDelivery.publisherStreamId,
            readiness: input.runtime.readiness,
            socketServer: input.runtime.wsQBoxServerService.socket,
            sessionRoutes: input.runtime.sessionRoutes,
            readGuestRoom: construction.readGuestRoom,
            appClientInboxService: input.runtime.appClientInboxService,
            readWsConnectTicket: (ticketDigest) =>
                operations.readWsConnectTicket(ticketDigest, input.runtime.authSessionRepository),
            readWsConnectSession: (sessionId) =>
                operations.readWsConnectSession(sessionId, input.runtime.authSessionRepository),
            upgradeWebSocket: operations.upgradeWebSocket,
            nowEpochMs: input.nowEpochMs
        });
    };
}

function registerApiV1StateRoutes<
    Runtime extends ApiV1RouteInstallerRuntime,
    Topology extends ApiV1RouteInstallerTopology,
>(
    app: Hono,
    construction: ApiV1RouteConstruction<Runtime, Topology>,
    ws: Pick<RallarServerWsRouter, 'getTopicPolicy'>
): void {
    const { input, requireSession, snapshots } = construction;
    const requireTransportSession = createRequireTransportSession(construction);
    configRoutes.registerConfigRoutes(app, {
        requireTransportSession,
        requireApiAuthSession: requireSession,
        now: input.nowEpochMs,
        createTokenId: input.createTokenId,
        appAuthInbox: input.runtime.appAuthInboxService,
        closeLoggedOutSessionSocket: (sessionId) => {
            closeLoggedOutSessionSocket(input.runtime.wsQBoxServerService.socket, sessionId);
        },
        passwordDerivationAdmission: input.runtime.passwordDerivationAdmission,
        authUserRepository: input.authUserRepository,
        authentication: input.authentication,
        operatorToken: input.operatorToken,
        publicConfiguration: input.publicConfiguration,
        build: input.build,
        getWsTopicPolicy: () => ws.getTopicPolicy()
    });
    registerAuthPasswordRoutes(app, {
        accounts: input.runtime.appAuthInboxService,
        requireApiAuthSession: requireSession,
        rateLimits: input.authentication.rateLimits
    });
    iceRoutes.registerIceRoutes(app, {
        requireApiAuthSession: requireTransportSession,
        configuration: input.ice,
        nowEpochMs: input.nowEpochMs,
        fetchTurnProvider: (request) => fetch(request),
        onTurnProviderFailure: ({ provider, reason }) =>
            console.error(`TURN provider ${provider} gave no ICE servers: ${reason}`)
    });
    snapshots.client(app);
    snapshots.group(app);
    spaStatisticsRoutes.registerSpaStatisticsRoutes(app, {
        statistics: input.admin.statistics,
        requireApiAuthSession: requireSession
    });
    registerApiV1GraphTopologyRoutes(app, construction);
}

function createRequireTransportSession<
    Runtime extends ApiV1RouteInstallerRuntime,
    Topology extends ApiV1RouteInstallerTopology,
>(
    construction: ApiV1RouteConstruction<Runtime, Topology>
): (request: ApiV1RouteAuthRequest) => Promise<IssuedAuthSession> {
    const { input, requireSession } = construction;
    return async (request: ApiV1RouteAuthRequest) =>
        await requireGuestOrAccountSession({
            request,
            readSnapshot: construction.readGuestRoom,
            nowEpochMs: input.nowEpochMs
        }, () => requireSession(request));
}

function registerApiV1GraphTopologyRoutes<
    Runtime extends ApiV1RouteInstallerRuntime,
    Topology extends ApiV1RouteInstallerTopology,
>(app: Hono, construction: ApiV1RouteConstruction<Runtime, Topology>): void {
    const { input, requireSession, snapshots } = construction;
    graphTopologyRoutes.registerGraphTopologyRoutes(app, {
        groupStateService: snapshots.graphGroupStateService,
        isTemporaryGroupAvailable: (group, now) =>
            input.topology.groupStateRepository.isTemporaryGroupAvailable(group, now),
        graphDiagnostics: {
            readScopedGlobalGraphDiagnostic,
            readGroupGraphDiagnostic
        },
        topologyQuery: input.topology.topologyQuery,
        topologyPlanning: input.topology.topologyPlanning,
        writeTopologyAppInbox: (authority, enqueue) =>
            graphTopologyRoutes.writeTopologyAppInbox(input.runtime.topologyInboxService, authority, enqueue),
        requireApiAuthSession: requireSession,
        adminClientIds: input.topology.adminClientIds,
        readLifecyclePolicy: (ref) => input.topology.groupStateRepository.readLifecyclePolicy(ref),
        readPlannedLayoutFingerprint: input.topology.readPlannedLayoutFingerprint,
        readPendingPresenceSummaryWorkCount: input.topology.readPendingPresenceSummaryWorkCount,
        reshapeGates: input.runtime.rtcTopologyExecutionRepository,
        strictReadAuthorization: input.strictReadAuthorization,
        now: input.nowEpochMs
    });
}

function registerApiV1AdministrationRoutes<
    Runtime extends ApiV1RouteInstallerRuntime,
    Topology extends ApiV1RouteInstallerTopology,
>(app: Hono, construction: ApiV1RouteConstruction<Runtime, Topology>): void {
    const { authorizeCrdtDocumentRead, input, requireSession } = construction;
    crdtAdminRoutes.registerCrdtAdminRoutes(app, {
        repository: input.crdtLogRepository,
        crdtAdminMutations: input.crdtMutations,
        adminClientIds: input.topology.adminClientIds,
        requireApiAdminSession: async (context) => await requireSession(context.req),
        requireApiUserSession: async (context) => await requireSession(context.req),
        authorizeCatchUp: authorizeCrdtDocumentRead
    });
    registerAdminRoomRoutes(app, {
        directory: input.admin.rooms,
        topologyWork: input.admin.topologyWork,
        topologyPlans: input.admin.topologyPlans,
        adminClientIds: input.topology.adminClientIds,
        requireApiAuthSession: requireSession
    });
    registerAdminOperationsRoutes(app, {
        adminClientIds: input.topology.adminClientIds,
        operations: input.admin.operations,
        requireApiAuthSession: requireSession
    });
    registerAdminAccountRoutes(app, {
        accounts: input.runtime.appAuthInboxService,
        adminClientIds: input.topology.adminClientIds,
        requireApiAuthSession: requireSession
    });
    registerAdminAccountRemovalRoute(app, {
        removal: input.accountRemoval,
        adminClientIds: input.topology.adminClientIds,
        requireApiAuthSession: requireSession
    });
    registerAdminRoomCloseRoute(app, {
        rooms: input.runtime.groupStateInboxService,
        adminClientIds: input.topology.adminClientIds,
        requireApiAuthSession: requireSession
    });
    adminSupportRoutes.registerAdminSupportRoutes(app, {
        adminClientIds: input.topology.adminClientIds,
        support: input.admin.support,
        requireApiAuthSession: requireSession
    });
    swaggerRoutes.installApiDocumentationRoutes(app);
}

const PRODUCTION_OPERATIONS: ApiV1RouteInstallerOperations<ApiV1Runtime> = {
    requireApiAuthSession,
    readWsConnectTicket: async (ticketDigest, repository) =>
        (await repository.findWebSocketTicketByDigestEntry(ticketDigest))?.value,
    readWsConnectSession: (sessionId, repository) => repository.findBySessionId(sessionId),
    upgradeWebSocket
};
