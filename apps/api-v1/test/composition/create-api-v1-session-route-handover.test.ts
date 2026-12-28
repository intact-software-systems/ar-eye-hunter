import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { WsDeliveryDiagnosticsEvent } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { createApiV1SessionRouteHandover } from '../../src/composition/create-api-v1-session-route-handover.ts';
import type { ApiV1DatabaseNotificationPort } from '../../src/db/api-v1-database-lifecycle.ts';
import type { ApiReplicaLinks } from '../../src/runtime/start-api-replica-links.ts';

test('only PostgreSQL pub/sub joins this process to others: any other mode reads, listens and publishes nothing', async () => {
    for (const mode of ['local', 'disabled'] as const) {
        const port = new RecordingNotificationPort();
        const handover = createApiV1SessionRouteHandover({
            holderId: 'holder',
            socketServer: new JsonWebSocketServer(),
            database: UNREAD_DATABASE,
            mode,
            notification: port,
            links: createRecordingLinks([]),
            isOwnLeaseValid: () => false,
            deliveryDiagnostics: () => assert.fail('the only process refuses no delivery')
        });
        const stop = handover.start();
        assert.deepEqual(await handover.rememberCommittedAndReadPredecessors('session', 1), []);
        // No other process can take the session over, so the lapsed lease refuses nothing.
        assert.deepEqual(handover.registerConnect(CONNECT), { status: 'registered', claim: undefined });
        assert.equal(handover.decideDelivery(CONNECTION), 'write');
        await stop();
        assert.deepEqual(port.listened, []);
    }
});

test('PostgreSQL pub/sub listens on the session route channel and requires the notification port', async () => {
    const input = {
        holderId: 'holder',
        socketServer: new JsonWebSocketServer(),
        database: UNREAD_DATABASE,
        mode: 'postgres',
        links: createRecordingLinks([]),
        isOwnLeaseValid: () => false,
        deliveryDiagnostics: () => undefined
    } as const;
    const port = new RecordingNotificationPort();
    const handover = createApiV1SessionRouteHandover({ ...input, notification: port });
    const stop = handover.start();
    assert.deepEqual(handover.registerConnect(CONNECT), { status: 'lease-lapsed' });
    await stop();
    assert.deepEqual(port.listened, ['ws-session-route']);
    assert.throws(() => createApiV1SessionRouteHandover({ ...input, notification: null }), TypeError);
});

test('PostgreSQL pub/sub sends a claim over the replica links and as a NOTIFY', async () => {
    const sentOverLinks: object[] = [];
    const port = new RecordingNotificationPort();
    const handover = createApiV1SessionRouteHandover({
        holderId: 'holder',
        socketServer: new JsonWebSocketServer(),
        database: UNREAD_DATABASE,
        mode: 'postgres',
        notification: port,
        links: createRecordingLinks(sentOverLinks),
        isOwnLeaseValid: () => true,
        deliveryDiagnostics: () => undefined
    });
    const claim = {
        kind: 'session-route-claim',
        sessionId: 'session',
        generationVersion: 2,
        isOpen: true,
        awaitedHolderIds: ['other']
    } as const;

    handover.publishClaim(claim);

    const wire = { ...claim, version: 1, channel: 'ws-session-route' };
    assert.deepEqual(sentOverLinks, [wire]);
    assert.deepEqual(port.notified, [wire]);
});

test('a unicast refused because this process\'s lease ran out is reported to the WS delivery diagnostics', async () => {
    const lease = { isValid: true };
    const events: WsDeliveryDiagnosticsEvent[] = [];
    const handover = createApiV1SessionRouteHandover({
        holderId: 'holder',
        socketServer: new JsonWebSocketServer(),
        database: UNREAD_DATABASE,
        mode: 'postgres',
        notification: new RecordingNotificationPort(),
        links: createRecordingLinks([]),
        isOwnLeaseValid: () => lease.isValid,
        deliveryDiagnostics: (event) => events.push(event)
    });
    assert.deepEqual(handover.registerConnect(CONNECT), { status: 'registered', claim: undefined });
    assert.equal(handover.decideDelivery(CONNECTION), 'write');
    assert.deepEqual(events, []);

    lease.isValid = false;
    assert.equal(handover.decideDelivery(CONNECTION), 'refuse');
    assert.deepEqual(events, [{ kind: 'unicast-refused-lease-lapsed' }]);
});

const CONNECTION = { id: 'session', generationId: 'generation', isOpen: true };

const CONNECT = {
    sessionId: 'session',
    generationId: 'generation',
    generationVersion: 1,
    predecessors: [],
    startedAtMs: Number.MAX_SAFE_INTEGER
};

const UNREAD_DATABASE = new Proxy({} as PSqlSql, {
    get: () => {
        throw new Error('The database is not read');
    }
});

/** Two links, both up. */
function createRecordingLinks(sent: object[]): Pick<ApiReplicaLinks, 'sendNotice' | 'onNoticeDo'> {
    return {
        sendNotice: (notice) => {
            sent.push(notice);
        },
        onNoticeDo: () => {}
    };
}

class RecordingNotificationPort implements ApiV1DatabaseNotificationPort {
    readonly listened: string[] = [];
    readonly notified: object[] = [];

    listen(channel: string): Promise<void> {
        this.listened.push(channel);
        return Promise.resolve();
    }

    notify(_channel: string, message: object): Promise<void> {
        this.notified.push(message);
        return Promise.reject(new Error('Nothing is published'));
    }
}
