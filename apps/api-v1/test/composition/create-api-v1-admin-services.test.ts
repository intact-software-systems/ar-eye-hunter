import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { NO_DIRECT_MESSAGE_COUNTS, NO_RTC_SIGNAL_COUNTS } from '../../../../packages/tests/shared-server/rallar-system/communication/rtc-signaling-fixture.ts';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { InMemoryRallarCrdtLogRepository } from '@shared-server/rallar-system/crdt/persistence/in-memory-crdt-log-repository.ts';
import { emptyGroupFormationMetrics } from '@shared-server/rallar-system/observability/formation-metrics.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { createDefaultWsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { createRtcTopologyAdminMetrics } from '../../../../packages/tests/shared-server/rallar-system/admin-operations/test-support/create-rtc-topology-admin-metrics.ts';
import {
    createApiV1AdminServices,
    readApiV1WebSocketStatus,
    type CreateApiV1AdminServicesInput
} from '../../src/composition/create-api-v1-admin-services.ts';

const NOW_EPOCH_MS = 10_000;
const ADMIN_SESSION: AuthSession = {
    clientId: 'admin',
    username: 'admin',
    accessToken: 'token',
    sessionId: 'session-open',
    expiresAtEpochMs: NOW_EPOCH_MS + 1_000
};

test('admin services read current websocket status after construction', async () => {
    const socket = new JsonWebSocketServer();
    const services = createApiV1AdminServices(
        createInput(() => readApiV1WebSocketStatus(socket))
    );
    socket.connections.set(
        'connection-open',
        new ConnectionContext({ id: 'connection-open', socket: createSocket(WebSocket.OPEN) })
    );

    const realtime = await services.operations.realtime.run({
        adminSession: ADMIN_SESSION
    });
    const support = await services.support.explainClient({
        adminSession: ADMIN_SESSION,
        traceId: 'trace-api-v1-admin-services',
        request: {
            scope: { applicationId: 'app', workspaceId: 'workspace' },
            principalId: 'admin'
        }
    });
    const statistics = await services.statistics.readMyRealtimeStatus({
        authSession: ADMIN_SESSION,
        scope: { applicationId: 'app', workspaceId: 'workspace' }
    });

    assert.equal(realtime.websocket.connectionCount, 1);
    assert.equal(realtime.websocket.openConnectionCount, 1);
    assert.deepEqual(realtime.caches, { groupAudienceSnapshots: 3, groupAudienceMemberships: 5, processLocal: true });
    assert.deepEqual(realtime.rtcTopology, {
        metrics: createRtcTopologyAdminMetrics({ topologyUpdateCount: 1 }),
        processLocal: true
    });
    assert.equal(
        support.facts.find((fact) => fact.label === 'client.websocket.openConnectionCount')?.value,
        1
    );
    assert.equal(statistics.realtime.currentSessionOpen, false);

    socket.connections.set(
        'session-open',
        new ConnectionContext({ id: 'session-open', socket: createSocket(WebSocket.OPEN) })
    );
    const current = await services.statistics.readMyRealtimeStatus({
        authSession: ADMIN_SESSION,
        scope: { applicationId: 'app', workspaceId: 'workspace' }
    });
    assert.equal(current.realtime.currentSessionOpen, true);
});

test(
    'admin services propagate websocket status failures without an empty ' +
        'fallback',
    async () => {
        const failure = new Error('websocket status failed');
        const services = createApiV1AdminServices(
            createInput(() => {
                throw failure;
            })
        );

        assert.throws(
            () => services.operations.realtime.run({ adminSession: ADMIN_SESSION }),
            (error) => error === failure
        );
        await assert.rejects(
            () =>
                services.support.explainClient({
                    adminSession: ADMIN_SESSION,
                    traceId: 'trace-api-v1-admin-services',
                    request: {
                        scope: { applicationId: 'app', workspaceId: 'workspace' },
                        principalId: 'admin'
                    }
                }),
            (error) => error === failure
        );
        await assert.rejects(
            () =>
                services.statistics.readMyRealtimeStatus({
                    authSession: ADMIN_SESSION,
                    scope: { applicationId: 'app', workspaceId: 'workspace' }
                }),
            (error) => error === failure
        );
    }
);

function createInput(
    readWebSocketStatus: CreateApiV1AdminServicesInput['readWebSocketStatus']
): CreateApiV1AdminServicesInput {
    return {
        database: createDatabase(),
        databaseMode: 'pglite-memory',
        databasePubSubMode: 'local',
        nowEpochMs: () => NOW_EPOCH_MS,
        serviceId: 'api-test',
        timing: () => {},
        readWebSocketStatus,
        readRtcTopologyMetrics: () => createRtcTopologyAdminMetrics({ topologyUpdateCount: 1 }),
        resetRtcTopologyMetrics: () => {},
        readGroupFormationMetrics: emptyGroupFormationMetrics,
        resetGroupFormationMetrics: () => {},
        readAlmReceipts: () => ({ capacity: 256, messages: [] }),
        readAlmReceiptLosses: () => ({
            droppedCounts: 0,
            expiredOpenReceipts: 0,
            unstoredTerminalReceipts: 0,
            absentEndedHeads: 0,
            abandonedEndedReceipts: 0,
            failedEnds: 0,
            failedOpens: 0,
            failedCounts: 0
        }),
        readAlmCapacity: () => createDefaultWsQueueBoxServerCapacityCounts().getCounts(),
        readAlmInboundLosses: () => ({ lostParks: 0, droppedIdentityConflictNacks: 0, droppedUnreachableListNacks: 0 }),
        readCacheSizes: () => ({ groupAudienceSnapshots: 3, groupAudienceMemberships: 5 }),
        readAppOutboxExhaustedRows: () => ({}),
        readAlmDeliveredMarkers: () => Promise.resolve(0),
        readRtcSignalCounts: () => NO_RTC_SIGNAL_COUNTS,
        readFastMessageCounts: () => NO_DIRECT_MESSAGE_COUNTS,
        readReplicaLinks: () => ({
            mode: 'disabled' as const,
            links: [],
            refusals: {
                busy: 0,
                silent: 0,
                'hello-refused': 0,
                'unknown-peer': 0,
                'proof-refused': 0,
                'verifier-refused': 0,
                'out-of-turn': 0,
                'frame-too-large': 0
            },
            proofRefusals: {
                'not-a-certificate': 0,
                'wrong-authority': 0,
                'not-yet-valid': 0,
                expired: 0,
                'bad-signature': 0
            },
            notices: { sent: 0, dropped: { 'link-down': 0, 'link-full': 0 } },
            processLocal: true
        }),
        crdtAdminRepository: new InMemoryRallarCrdtLogRepository({
            now: () => NOW_EPOCH_MS
        }),
        ...createStateReaders(),
        appAdminInboxService: {
            pruneExpired: rejectUnusedOperation
        },
        crdtAdminMutations: {
            writeCrdtAdminMutation: () => Promise.reject(new Error('mutation not used'))
        },
        topologyInboxService: {
            writeAuthenticatedHttpEntryUntilCompletionResult: rejectUnusedOperation
        }
    };
}

function createStateReaders(): Pick<CreateApiV1AdminServicesInput, 'topologyQuery' | 'readLifecyclePolicy' | 'clientStateService' | 'groupStateService'> {
    return {
        topologyQuery: {
            readTopologyView: rejectUnusedOperation
        },
        readLifecyclePolicy: rejectUnusedOperation,
        clientStateService: {
            readSnapshot: () => Promise.resolve(undefined),
            readPresenceSnapshot: () => Promise.resolve(undefined),
            listRecentEvents: () => Promise.resolve([])
        },
        groupStateService: {
            readSnapshot: () => Promise.resolve(undefined),
            readCurrentSnapshot: () => Promise.resolve(undefined),
            listRecentEvents: () => Promise.resolve([]),
            listSnapshots: () => Promise.resolve([]),
            listSnapshotsPage: () =>
                Promise.resolve({
                    snapshots: [],
                    scannedGroupCount: 0,
                    hasMore: false
                }),
            listEvents: () => Promise.resolve([])
        }
    };
}

function createDatabase(): PSqlSql {
    return Object.assign(
        function<T> (): Promise<T> {
            return Promise.reject(new Error('query not used'));
        },
        {
            begin<T>(_operation: (transaction: PSqlSql) => Promise<T>): Promise<T> {
                return Promise.reject(new Error('transaction not used'));
            }
        }
    );
}

function rejectUnusedOperation<T>(): Promise<T> {
    return Promise.reject(new Error('operation not used'));
}

function createSocket(readyState: WebSocket['readyState']): TestWebSocket {
    return new TestWebSocket(readyState);
}

class TestWebSocket extends EventTarget implements WebSocket {
    readonly CONNECTING = WebSocket.CONNECTING;
    readonly OPEN = WebSocket.OPEN;
    readonly CLOSING = WebSocket.CLOSING;
    readonly CLOSED = WebSocket.CLOSED;
    readonly bufferedAmount = 0;
    readonly extensions = '';
    readonly protocol = '';
    readonly url = 'ws://test.invalid';
    readonly readyState: WebSocket['readyState'];
    binaryType: BinaryType = 'blob';
    onclose: WebSocket['onclose'] = null;
    onerror: WebSocket['onerror'] = null;
    onmessage: WebSocket['onmessage'] = null;
    onopen: WebSocket['onopen'] = null;

    constructor(readyState: WebSocket['readyState']) {
        super();
        this.readyState = readyState;
    }

    close(): void {}

    send(): number {
        return 1;
    }
}
