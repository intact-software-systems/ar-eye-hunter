import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { createApiV1SessionRouteHandover } from '../../src/composition/create-api-v1-session-route-handover.ts';
import type { ApiV1DatabaseNotificationPort } from '../../src/db/api-v1-database-lifecycle.ts';

test('only PostgreSQL pub/sub joins this process to others: any other mode reads, listens and publishes nothing', async () => {
    for (const mode of ['local', 'disabled'] as const) {
        const port = new RecordingNotificationPort();
        const handover = createApiV1SessionRouteHandover({
            holderId: 'holder',
            socketServer: new JsonWebSocketServer(),
            database: UNREAD_DATABASE,
            mode,
            notification: port,
            isOwnLeaseValid: () => false
        });
        const stop = handover.start();
        assert.deepEqual(await handover.rememberCommittedAndReadPredecessors('session', 1), []);
        // No other process can take the session over, so the lapsed lease refuses nothing.
        assert.deepEqual(handover.registerConnect(CONNECT), { status: 'registered', claim: undefined });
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
        isOwnLeaseValid: () => false
    } as const;
    const port = new RecordingNotificationPort();
    const handover = createApiV1SessionRouteHandover({ ...input, notification: port });
    const stop = handover.start();
    assert.deepEqual(handover.registerConnect(CONNECT), { status: 'lease-lapsed' });
    await stop();
    assert.deepEqual(port.listened, ['ws-session-route']);
    assert.throws(() => createApiV1SessionRouteHandover({ ...input, notification: null }), TypeError);
});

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

class RecordingNotificationPort implements ApiV1DatabaseNotificationPort {
    readonly listened: string[] = [];

    listen(channel: string): Promise<void> {
        this.listened.push(channel);
        return Promise.resolve();
    }

    notify(_channel: string, _message: object): Promise<void> {
        return Promise.reject(new Error('Nothing is published'));
    }
}
