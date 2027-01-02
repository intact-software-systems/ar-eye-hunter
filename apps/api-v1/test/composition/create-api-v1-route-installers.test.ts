import { SessionViewObservers } from '@shared/services/ws-queue-box-server/session-view-observers.ts';
import { test } from 'bun:test';
import { Hono } from 'hono';
import { WSContext, type WSEvents } from 'hono/ws';
import assert from 'node:assert/strict';
import { TEST_STATE_EVENT_RETENTION_LIMITS } from '../../../../packages/tests/shared-server/rallar-system/state-events/retention/test-state-event-retention-limits.ts';

import { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import type { ToAuthorisedWsClientConnectEnqueueInput } from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import { InMemoryRallarCrdtLogRepository } from '@shared-server/rallar-system/crdt/persistence/in-memory-crdt-log-repository.ts';
import type { RuntimeStateReadBatchSelection, RuntimeStateReadBatchSelector } from '@shared-server/runtime-state/read-batch/runtime-state-read-batch.ts';
import type { RuntimeStateRepositoryLike } from '@shared-server/runtime-state/runtime-state-repository.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';
import { Either } from '@shared/resilience/Either.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';
import { SOCKET_CLOCK_REPLY_PREFIX, socketClockRequest } from '@shared/websocket/socket-clock.ts';

import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { TEST_WS_CONNECTION_HOLDER_ID } from '../../../../packages/tests/shared-server/rallar-system/client-state/connection-holder/test-support/test-ws-connection-holder.ts';
import { NO_DECLARATIONS } from '../../../../packages/tests/shared/api/ws-topic-policy/ws-topic-policy-messages.ts';
import { TestWebSocket } from '../../../../packages/tests/shared/websocket/test-web-socket.ts';
import {
    constructApiV1RouteInstallers,
    type ApiV1RouteInstallerOperations,
    type ApiV1RouteInstallerRuntime,
    type ApiV1RouteInstallerTopology,
    type CreateApiV1RouteInstallersInput
} from '../../src/composition/create-api-v1-route-installers.ts';
import { releaseAuthorisedWsCloseFacts } from '../../src/runtime/rtc-topology/authorised-ws-connection-registry.ts';
import { authenticationRequired } from '../../src/services/request-auth-service.ts';
import { createActiveClientSession, createClientSnapshot } from '../client-state/client-state-route-test-runtime.ts';
import { createTestSessionRouteHandover } from '../create-test-session-route-handover.ts';
import { createGroupStateRouteSnapshotWithMember, TEST_GROUP_SCOPE } from '../group-state/group-state-route-test-runtime.ts';
import { createTracedApiTestApp } from '../services/create-traced-api-test-app.ts';

test('route installers mount representative API and websocket behavior in order', async () => {
    const app = new Hono();
    const installers = constructApiV1RouteInstallers(createInput(), TEST_OPERATIONS);

    installers.webSocket(app);
    for (const install of installers.rest) {
        install(app, { getTopicPolicy: () => NO_DECLARATIONS });
    }

    assert.equal((await app.request('/api/ws/session-1')).status, 426);
    const config = await (await app.request('/api/config')).json();
    assert.deepEqual(config, {
        apiBaseUrl: 'http://localhost:8080',
        wsBaseUrl: 'ws://localhost:8080',
        endpoints: { createWs: '/api/ws/:id' },
        rtcReplacedLayoutOverlapMs: 7_000,
        serverPeerId: 'default-qbox-server',
        wsTopicPolicy: NO_DECLARATIONS
    });
    assert.deepEqual((await (await app.request('/api/time')).json()).build, INSTALLED_BUILD);
    assert.equal((await app.request('/api/webrtc/ice')).status, 401);
    assert.equal(
        (await app.request('/api/state/apps/app/workspaces/workspace/clients/alice')).status,
        400
    );
    assert.equal(
        (await app.request('/api/state/apps/app/workspaces/workspace/groups/group')).status,
        400
    );
    assert.equal(
        (await app.request('/api/state/apps/app/workspaces/workspace/graphs/global?refresh=bogus'))
            .status,
        400
    );
    assert.equal(
        (await app.request('/api/state/apps/app/workspaces/workspace/stats/summary')).status,
        401
    );
    assert.equal((await app.request('/api/admin/operations/overview')).status, 401);
    assert.equal((await app.request('/api/admin/operations/rooms/apps/app/workspaces/workspace')).status, 401);
    assert.equal(
        (await app.request('/api/admin/support/explain/queue-item', { method: 'POST' })).status,
        401
    );
    assert.equal((await app.request('/api/crdt/catch-up', { method: 'POST' })).status, 401);
    const eventPath = '/api/state/apps/app/workspaces/workspace/groups/lobby/event';
    assert.equal((await app.request(eventPath)).status, 401);
    assert.equal(
        (await app.request(eventPath + '/requests/event-authority-request-01', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'leave-queue' })
        })).status,
        401
    );
    assert.equal(
        (await app.request('/api/state/apps/app/workspaces/workspace/temporary-rooms/requests/temporary-authority-01', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}'
        })).status,
        403
    );
    const movePath = '/api/state/apps/app/workspaces/workspace/group-moves';
    assert.equal((await app.request(movePath)).status, 401);
    assert.equal((await app.request(`${movePath}/requests/request-1`, { method: 'POST' })).status, 401);
    assert.equal((await app.request('/api/friends/apps/app/workspaces/workspace')).status, 401);
    assert.equal((await app.request('/api/friends/requests/request-1', { method: 'POST' })).status, 401);
    assert.equal((await app.request('/api/parties/apps/app/workspaces/workspace')).status, 401);
    assert.equal((await app.request('/api/parties/apps/app/workspaces/workspace/requests/request-1', { method: 'POST' })).status, 401);
    assert.equal((await app.request('/api/matchmaking/apps/app/workspaces/workspace')).status, 401);
    assert.equal((await app.request('/api/matchmaking/apps/app/workspaces/workspace/requests/request-1', { method: 'POST' })).status, 401);
    assert.equal((await app.request('/api/tournaments/apps/app/workspaces/workspace/tournaments/cup')).status, 401);
    assert.equal((await app.request('/api/tournaments/apps/app/workspaces/workspace/catalog')).status, 401);
    assert.equal((await app.request('/api/docs')).status, 200);
});

test('a guest self-read follows the current seat when another replica remembers the prior membership', async () => {
    const room = { ...TEST_GROUP_SCOPE, groupId: 'market' };
    const guest = await toRoomGuestCredential(room, 'a1'.repeat(32));
    const snapshot = createGroupStateRouteSnapshotWithMember('market', guest.clientId, 'active');
    const admitted = {
        ...snapshot,
        members: snapshot.members.map((member) => ({
            ...member,
            guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: 60_000 }
        }))
    };
    const absent = { ...snapshot, members: [] };
    let current: typeof snapshot = admitted;
    let previous: typeof snapshot = absent;
    const input = createInput();
    const runtime = {
        ...input.runtime,
        groupStateService: {
            ...input.runtime.groupStateService,
            readSnapshot: async () => previous,
            readCurrentSnapshot: async () => current
        },
        clientRestSnapshotReadSelector: {
            read: async () => ({ status: 'found' as const, source: 'durable' as const, snapshot: createClientSnapshot(guest.clientId) })
        }
    };
    const app = new Hono();
    for (const install of constructApiV1RouteInstallers({ ...input, runtime }, TEST_OPERATIONS).rest) {
        install(app, { getTopicPolicy: () => NO_DECLARATIONS });
    }
    const path = '/api/state/apps/' + room.applicationId + '/workspaces/' + room.workspaceId + '/clients/' + guest.clientId;
    const headers = { authorization: 'Bearer ' + guest.accessToken, 'x-client-id': guest.clientId };
    assert.equal((await app.request(path, { headers })).status, 200);
    previous = current;
    current = absent;
    assert.equal((await app.request(path, { headers })).status, 403);
});

test('the installed websocket route waits for the runtime readiness and names the runtime delivery stream as holder', async () => {
    const enqueued: ToAuthorisedWsClientConnectEnqueueInput[] = [];
    let ready = (): void => undefined;
    const readiness = new Promise<void>((resolve) => {
        ready = resolve;
    });
    const input = createInput();
    const runtime: ApiV1RouteInstallerRuntime = {
        ...input.runtime,
        rtcTopologyDelivery: { publisherStreamId: INSTALLED_HOLDER_ID },
        readiness,
        appClientInboxService: {
            ...input.runtime.appClientInboxService,
            writeAuthorisedWsClientConnect: async (connect) => {
                enqueued.push(connect);
                return Either.ofRight({ status: 'inactive', sessionId: connect.authSession.sessionId, generationId: connect.generationId });
            }
        }
    };
    const app = createTracedApiTestApp();
    constructApiV1RouteInstallers({ ...input, runtime }, TICKETED_WS_OPERATIONS).webSocket(app);

    const response = app.request('http://localhost/api/ws/session-1?ticket=ticket-1', {
        headers: { upgrade: 'websocket' }
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const enqueuedBeforeReadiness = enqueued.length;
    ready();

    assert.equal(enqueuedBeforeReadiness, 0);
    assert.equal((await response).status, 409);
    assert.deepEqual(enqueued.map((connect) => connect.holderId), [INSTALLED_HOLDER_ID]);
});

test('the installed websocket route answers a socket clock request with the installed build', async () => {
    const input = createInput();
    const upgrades: WSEvents<ConnectionContext.Socket>[] = [];
    const runtime: ApiV1RouteInstallerRuntime = {
        ...input.runtime,
        rtcTopologyDelivery: { publisherStreamId: INSTALLED_HOLDER_ID },
        appClientInboxService: {
            ...input.runtime.appClientInboxService,
            writeAuthorisedWsClientConnect: async (connect) =>
                Either.ofRight({
                    status: 'ok',
                    result: {
                        snapshot: {
                            ...createClientSnapshot('player'),
                            activeSessions: [createActiveClientSession(connect.authSession.sessionId, connect.generationId)]
                        },
                        event: null
                    }
                })
        }
    };
    const app = createTracedApiTestApp();
    constructApiV1RouteInstallers({ ...input, runtime }, {
        ...TICKETED_WS_OPERATIONS,
        upgradeWebSocket: async (_context, events) => {
            upgrades.push(events);
            return new Response(null);
        }
    }).webSocket(app);
    const response = await app.request('http://localhost/api/ws/session-1?ticket=ticket-1', {
        headers: { upgrade: 'websocket' }
    });
    const socket = new TestWebSocket('ws://player');
    const ws = new WSContext({
        raw: socket,
        readyState: TestWebSocket.OPEN,
        send: (data) => socket.send(data),
        close: (code, reason) => socket.close(code, reason)
    });
    const nonce = crypto.randomUUID();

    socket.open();
    upgrades[0]?.onOpen?.(new Event('open'), ws);
    await upgrades[0]?.onMessage?.(new MessageEvent('message', { data: socketClockRequest(nonce) }), ws);

    assert.equal(response.status, 101);
    const prefix = SOCKET_CLOCK_REPLY_PREFIX + nonce + ' ';
    const reply = socket.sent.find((frame) => frame.startsWith(prefix));
    assert.deepEqual(JSON.parse(reply?.slice(prefix.length) ?? 'null')?.build, INSTALLED_BUILD);
    const connection = runtime.wsQBoxServerService.socket.connections.get('session-1');
    assert.ok(connection);
    releaseAuthorisedWsCloseFacts({ ...connection, sessionId: connection.id, disconnectedAtEpochMs: 2, reason: 'test-finished' });
});

test('the installed logout route closes the open socket of that session alone, with no queue worker running', async () => {
    const input = createInput();
    const socketServer = new JsonWebSocketServer();
    const [loggedOut, other] = ['session-1', 'session-2'].map((id) => {
        const socket = new TestWebSocket(`ws://${id}`);
        socket.open();
        socketServer.registerConnection(new ConnectionContext({ id, socket }), 1);
        return socket;
    });
    const runtime: ApiV1RouteInstallerRuntime = {
        ...input.runtime,
        wsQBoxServerService: { ...input.runtime.wsQBoxServerService, socket: socketServer },
        appAuthInboxService: {
            ...input.runtime.appAuthInboxService,
            logoutSession: async () => Either.ofRight({ loggedOut: true })
        }
    };
    const app = createTracedApiTestApp();
    const installers = constructApiV1RouteInstallers({ ...input, runtime }, {
        ...TEST_OPERATIONS,
        requireApiAuthSession: async () => ({
            clientId: 'player',
            username: 'player',
            accessToken: 'access-token',
            sessionId: 'session-1',
            issuedAtEpochMs: 1,
            expiresAtEpochMs: Number.MAX_SAFE_INTEGER
        })
    });
    for (const install of installers.rest) {
        install(app, { getTopicPolicy: () => NO_DECLARATIONS });
    }

    const response = await app.request('/api/auth/logout/requests/InstalledLogoutRequest_0123', { method: 'POST', body: '{}' });

    assert.equal(response.status, 200);
    assert.deepEqual(loggedOut?.closedWith, { code: 1000, reason: 'auth-logout' });
    assert.equal(other?.closedWith, undefined);
});

const INSTALLED_HOLDER_ID = '00000000-0000-4000-8000-0000000000b2';
const INSTALLED_BUILD: PlatformBuild = { id: 'b'.repeat(40), committedAtEpochMs: 1_800_000_000_000 };

const TEST_OPERATIONS: ApiV1RouteInstallerOperations<ApiV1RouteInstallerRuntime> = {
    requireApiAuthSession: rejectUnauthenticated,
    readWsConnectTicket: rejectUnusedOperation,
    readWsConnectSession: rejectUnusedOperation,
    upgradeWebSocket: rejectUnusedOperation
};

/** A live ticket and session for `session-1`, so an upgrade request reaches the connect it enqueues. */
const TICKETED_WS_OPERATIONS: ApiV1RouteInstallerOperations<ApiV1RouteInstallerRuntime> = {
    ...TEST_OPERATIONS,
    readWsConnectTicket: async (ticketDigest) => ({
        ticketDigest,
        accessTokenDigest: 'access-token-digest',
        sessionId: 'session-1',
        clientId: 'player',
        issuedAtEpochMs: 1,
        expiresAtEpochMs: Number.MAX_SAFE_INTEGER,
        generationVersion: 1
    }),
    readWsConnectSession: async (sessionId) => ({
        clientId: 'player',
        username: 'player',
        sessionId,
        accessTokenDigest: 'access-token-digest',
        issuedAtEpochMs: 1,
        expiresAtEpochMs: Number.MAX_SAFE_INTEGER
    })
};

function createInput(): CreateApiV1RouteInstallersInput<ApiV1RouteInstallerRuntime, ApiV1RouteInstallerTopology> {
    return {
        runtime: createRuntime(),
        topology: createTopology(),
        admin: createAdmin(),
        ...createFeatureInputs(),
        nearby: null,
        eventInvitations: null,
        crdtLogRepository: new InMemoryRallarCrdtLogRepository({ now: () => 1_000 }),
        crdtMutations: {
            writeCrdtAdminMutation: () => Promise.reject(new Error('mutation not used'))
        },
        authUserRepository: new AuthUserRepository(new UnusedRuntimeStateRepository()),
        authentication: createAuthentication(),
        operatorToken: { mode: 'disabled', allowedClientIds: [], ttlMs: 86_400_000 },
        publicConfiguration: {
            apiBaseUrl: 'http://localhost:8080',
            wsBaseUrl: 'ws://localhost:8080',
            endpoints: { createWs: '/api/ws/:id' },
            rtcReplacedLayoutOverlapMs: 7_000,
            serverPeerId: 'default-qbox-server'
        },
        build: INSTALLED_BUILD,
        ice: {
            mode: 'local',
            cacheTtlMs: 300_000,
            rateLimit: { windowMs: 60_000, requests: 20 }
        },
        ...createGroupPolicyInputs(),
        strictReadAuthorization: false,
        stateEventRetention: TEST_STATE_EVENT_RETENTION_LIMITS,
        nowEpochMs: () => 1_000,
        createTokenId: () => 'token-id'
    };
}

function createFeatureInputs(): Pick<
    CreateApiV1RouteInstallersInput,
    | 'accountRemoval'
    | 'parties'
    | 'series'
    | 'roomEvents'
    | 'roomMoveLists'
    | 'roomViewing'
    | 'tournaments'
    | 'matchmaking'
    | 'friends'
> {
    return {
        accountRemoval: { remove: rejectUnusedOperation },
        roomMoveLists: {
            change: { submit: rejectUnusedOperation },
            moveLists: { readPage: rejectUnusedOperation, readOwnShare: rejectUnusedOperation },
            turnAlerts: null
        },
        roomViewing: { change: { submit: rejectUnusedOperation }, readMemberViewing: rejectUnusedOperation },
        parties: {
            offers: null,
            reader: { read: rejectUnusedOperation },
            mutation: { submit: rejectUnusedOperation },
            mutationQuota: { timebasedFilterMs: 60000, maxNumberToAllow: 60 }
        },
        series: { read: rejectUnusedOperation, readHost: rejectUnusedOperation, preview: rejectUnusedOperation, mutate: { submit: rejectUnusedOperation } },
        roomEvents: {
            createGuest: { submit: rejectUnusedOperation },
            guestTransferred: rejectUnusedOperation,
            pushPublicKey: null,
            read: rejectUnusedOperation,
            readOrganizer: rejectUnusedOperation,
            mutate: { submit: rejectUnusedOperation }
        },
        tournaments: {
            catalog: { read: rejectUnusedOperation },
            reader: { read: rejectUnusedOperation },
            mutation: { submit: rejectUnusedOperation },
            mutationQuota: { timebasedFilterMs: 60000, maxNumberToAllow: 60 }
        },
        matchmaking: {
            reader: { read: rejectUnusedOperation },
            mutation: { submit: rejectUnusedOperation },
            mutationQuota: { timebasedFilterMs: 60000, maxNumberToAllow: 30 }
        },
        friends: {
            reader: { read: rejectUnusedOperation },
            mutation: { submit: rejectUnusedOperation },
            mutationQuota: { timebasedFilterMs: 60_000, maxNumberToAllow: 60 }
        }
    };
}

function createGroupPolicyInputs(): Pick<
    CreateApiV1RouteInstallersInput,
    | 'guestTransferWindowMsByApplication'
    | 'guestBookingByApplication'
    | 'guestEventPolicies'
    | 'temporaryRoomPolicies'
    | 'groupAdmission'
    | 'groupDefaultMaxMembers'
> {
    return {
        guestTransferWindowMsByApplication: {},
        guestBookingByApplication: {},
        guestEventPolicies: {},
        temporaryRoomPolicies: {},
        groupAdmission: {
            windowMs: 60_000,
            joinPrincipal: 60,
            joinGroup: 600,
            presencePrincipal: 120,
            presenceGroup: 1_200
        },
        groupDefaultMaxMembers: null
    };
}

function createAuthentication(): CreateApiV1RouteInstallersInput['authentication'] {
    return {
        adminClientIds: ['admin'],
        agentSessionTicketTtlMs: 60_000,
        rateLimits: {
            windowMs: 60_000,
            loginIp: 30,
            loginUsername: 5,
            registrationIp: 20,
            registrationUsername: 5,
            webSocketTicket: 30
        },
        registrationInvitationCode: null,
        registrationMode: 'public',
        sessionTtlMs: 2_592_000_000,
        staticClients: [],
        webSocketTicketTtlMs: 30_000
    };
}

function createRuntime(): ApiV1RouteInstallerRuntime {
    const socketServer = new JsonWebSocketServer();
    return {
        sessionRoutes: createTestSessionRouteHandover(socketServer, undefined).sessionRoutes,
        roomViewAudience: { take: () => null },
        wsQBoxServerService: { socket: socketServer, sessionViewObservers: new SessionViewObservers() },
        rtcTopologyDelivery: { publisherStreamId: TEST_WS_CONNECTION_HOLDER_ID },
        readiness: Promise.resolve(),
        viewWatches: { mutate: { submit: rejectUnusedOperation } },
        ...createAuthRuntime(),
        ...createInboxRuntime(),
        clientStateService: {
            listEventPage: rejectUnusedOperation,
            listEvents: rejectUnusedOperation,
            listRecentEvents: rejectUnusedOperation,
            listSnapshots: rejectUnusedOperation,
            readCurrentSnapshot: rejectUnusedOperation,
            readPresenceSnapshot: rejectUnusedOperation,
            readSnapshot: rejectUnusedOperation
        },
        groupStateService: {
            move: { listForPrincipal: rejectUnusedOperation },
            sessionDirectory: { read: rejectUnusedOperation, listForPrincipal: rejectUnusedOperation },
            listEventPage: rejectUnusedOperation,
            listEvents: rejectUnusedOperation,
            listRecentEvents: rejectUnusedOperation,
            listSnapshots: rejectUnusedOperation,
            listSnapshotsForPrincipal: rejectUnusedOperation,
            readCurrentSnapshot: rejectUnusedOperation,
            readGroupSessionTopicSubscriptions: rejectUnusedOperation,
            readSnapshot: rejectUnusedOperation
        },
        clientRestSnapshotReadSelector: { read: rejectUnusedOperation },
        groupRestSnapshotReadSelector: { read: rejectUnusedOperation },
        topologyServices: { rttRepository: { listMeasurementEntriesForEndpoints: rejectUnusedOperation } },
        groupsRepository: { readSnapshot: rejectUnusedOperation },
        clientsRepository: { readSnapshot: rejectUnusedOperation },
        rtcTopologyExecutionRepository: { readTopologyReshapeGate: rejectUnusedOperation }
    };
}

function createInboxRuntime(): Pick<ApiV1RouteInstallerRuntime, 'appClientInboxService' | 'groupStateInboxService' | 'topologyInboxService'> {
    return {
        appClientInboxService: {
            writeAuthorisedWsClientConnect: rejectUnusedOperation,
            enqueueAuthorisedWsClientDisconnect: rejectUnusedOperation,
            enqueueAuthorisedWsClientConnectAbandon: rejectUnusedOperation,
            writeAuthenticatedEntryUntilCompletion: rejectUnusedOperation
        },
        groupStateInboxService: {
            writeAuthenticatedGroupEntryUntilCompletion: rejectUnusedOperation,
            writeGuestBookingUntilCompletion: rejectUnusedOperation,
            writeTemporaryGroupCreationUntilCompletion: rejectUnusedOperation,
            writeGuestAdmissionUntilCompletion: rejectUnusedOperation,
            writeQuickJoinUntilCompletion: rejectUnusedOperation,
            writeGroupMoveUntilCompletion: rejectUnusedOperation,
            closeGroupUntilCompletion: rejectUnusedOperation
        },
        topologyInboxService: {
            writeAuthenticatedEntryUntilCompletion: rejectUnusedOperation,
            writeAuthenticatedEntryUntilCompletionResult: rejectUnusedOperation,
            writeAuthenticatedHttpEntryUntilCompletionResult: rejectUnusedOperation
        }
    };
}

function createAuthRuntime(): Pick<ApiV1RouteInstallerRuntime, 'authSessionRepository' | 'appAuthInboxService' | 'passwordDerivationAdmission'> {
    return {
        authSessionRepository: {},
        appAuthInboxService: {
            registerUser: rejectUnusedOperation,
            upgradeUserVerifier: rejectUnusedOperation,
            issueSession: rejectUnusedOperation,
            logoutSession: rejectUnusedOperation,
            replayLogoutSessionWithCredentialProof: rejectUnusedOperation,
            issueWebSocketTicket: rejectUnusedOperation,
            issueAgentSessionTickets: rejectUnusedOperation,
            consumeAgentSessionTicket: rejectUnusedOperation,
            setAccountAccess: rejectUnusedOperation,
            issuePasswordReset: rejectUnusedOperation,
            changePassword: rejectUnusedOperation,
            resetPassword: rejectUnusedOperation
        },
        passwordDerivationAdmission: new AuthPasswordDerivationAdmission({ maxConcurrentDerivations: 1 })
    };
}

function createAdmin(): CreateApiV1RouteInstallersInput<ApiV1RouteInstallerRuntime, ApiV1RouteInstallerTopology>['admin'] {
    return {
        rooms: { read: rejectUnusedOperation },
        topologyWork: { read: rejectUnusedOperation },
        topologyPlans: { read: rejectUnusedOperation },
        operations: {
            overview: { run: rejectUnusedOperation },
            queues: { run: rejectUnusedOperation },
            realtime: { run: rejectUnusedOperation },
            state: { run: rejectUnusedOperation },
            crdt: { run: rejectUnusedOperation },
            system: { run: rejectUnusedOperation },
            metricsReset: { run: rejectUnusedOperation },
            topologyRecompute: { run: rejectUnusedOperation },
            prune: { run: rejectUnusedOperation },
            crdtIntegrity: { run: rejectUnusedOperation },
            crdtDebugExport: { run: rejectUnusedOperation },
            crdtCompact: { run: rejectUnusedOperation },
            crdtLifecycle: { run: rejectUnusedOperation },
            crdtErase: { run: rejectUnusedOperation }
        },
        support: {
            explainClient: rejectUnusedOperation,
            explainGroup: rejectUnusedOperation,
            explainRequest: rejectUnusedOperation,
            explainCrdtDocument: rejectUnusedOperation,
            explainQueueItem: rejectUnusedOperation
        },
        statistics: {
            readWorkspaceSummary: rejectUnusedOperation,
            readGroupStats: rejectUnusedOperation,
            readMyRealtimeStatus: rejectUnusedOperation
        }
    };
}

function createTopology(): ApiV1RouteInstallerTopology {
    return {
        topologyQuery: {
            readTopologyView: rejectUnusedOperation,
            readConfig: rejectUnusedOperation,
            readOverride: rejectUnusedOperation
        },
        topologyPlanning: {
            readTopologyPlanningAuthority: rejectUnusedOperation
        },
        adminClientIds: ['admin'],
        readPlannedLayoutFingerprint: () => Promise.resolve(null),
        readPendingPresenceSummaryWorkCount: rejectUnusedOperation,
        groupStateRepository: {
            isTemporaryGroupAvailable: rejectUnusedOperation,
            readLobbyOccupancy: rejectUnusedOperation,
            findGroupCheckpointEntry: rejectUnusedOperation,
            findLobbyCommitmentEntry: async () => undefined,
            readLifecyclePolicy: () => Promise.resolve({ status: 'absent' as const })
        }
    };
}

function rejectUnusedOperation<T>(): Promise<T> {
    return Promise.reject(new Error('route dependency not used'));
}

function rejectUnauthenticated<T>(): Promise<T> {
    return Promise.reject(authenticationRequired('Unauthorized: Missing bearer token'));
}

class UnusedRuntimeStateRepository implements RuntimeStateRepositoryLike {
    findEntry(): Promise<never> {
        return rejectUnusedOperation();
    }

    findAllEntries(): Promise<never> {
        return rejectUnusedOperation();
    }

    findExpiredKeys(): Promise<never> {
        return rejectUnusedOperation();
    }

    findEntriesByPrefixPage(): Promise<never> {
        return rejectUnusedOperation();
    }

    readRuntimeStateBatch(
        _selectors: readonly RuntimeStateReadBatchSelector[]
    ): Promise<readonly RuntimeStateReadBatchSelection[]> {
        return rejectUnusedOperation();
    }

    upsert(): Promise<never> {
        return rejectUnusedOperation();
    }

    deleteByKey(): Promise<never> {
        return rejectUnusedOperation();
    }

    deleteExpired(): Promise<never> {
        return rejectUnusedOperation();
    }
}
