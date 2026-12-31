import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';

import { createDefaultApiV1DatabaseLifecycle, type ApiV1DatabaseLifecycle } from '../../src/db/api-v1-database-lifecycle.ts';
import { waitUntil } from '../wait-for.ts';
import { startFakePostgresServer, type FakePostgresServer } from './fake-postgres-server.ts';

/** One connection each of the application pool and the listener pool. */
const POOL_CONNECTIONS = 2;
const TEST_TIMEOUT_MS = 20_000;

const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
    for (const stop of stops.splice(0)) {
        await stop();
    }
});

test('a question reaches the database on a connection of its own, which it closes', async () => {
    const { server, lifecycle } = await startLifecycle();

    assert.equal(await lifecycle.isReachable?.(), true);

    assert.equal(server.acceptedConnectionCount(), POOL_CONNECTIONS + 1);
    await waitForPoolConnectionsOnly(server);
}, TEST_TIMEOUT_MS);

test('a database that refuses a connection at its limit is reachable', async () => {
    const { server, lifecycle } = await startLifecycle();
    server.setConduct('refuses');

    assert.equal(await lifecycle.isReachable?.(), true);

    await waitForPoolConnectionsOnly(server);
}, TEST_TIMEOUT_MS);

test('a database that is slow to accept a connection is reachable', async () => {
    const { server, lifecycle } = await startLifecycle();
    server.setConduct('accepts-slowly');

    assert.equal(await lifecycle.isReachable?.(), true);
}, TEST_TIMEOUT_MS);

test('a database that refuses every connection is not reachable', async () => {
    const { server, lifecycle } = await startLifecycle();
    await server.stop();

    assert.equal(await lifecycle.isReachable?.(), false);
}, TEST_TIMEOUT_MS);

test('a question without an answer is not reachable, and the next one does not wait for it', async () => {
    const { server, lifecycle } = await startLifecycle();
    server.setConduct('hangs');
    assert.equal(await lifecycle.isReachable?.(), false);

    server.setConduct('answers');

    assert.equal(await lifecycle.isReachable?.(), true);
    await waitForPoolConnectionsOnly(server);
}, TEST_TIMEOUT_MS);

test('closing the lifecycle ends an unanswered question, and no later one opens a connection', async () => {
    const { server, lifecycle } = await startLifecycle();
    server.setConduct('hangs');
    const unanswered = lifecycle.isReachable?.();
    await waitUntil('the question to connect', () => server.acceptedConnectionCount() > POOL_CONNECTIONS);

    await lifecycle.close();

    assert.equal(await unanswered, false);
    assert.equal(await lifecycle.isReachable?.(), false);
    assert.equal(server.acceptedConnectionCount(), POOL_CONNECTIONS + 1);
    await waitUntil('every connection to close', () => server.openConnectionCount() === 0);
}, TEST_TIMEOUT_MS);

async function startLifecycle(): Promise<{ readonly server: FakePostgresServer; readonly lifecycle: ApiV1DatabaseLifecycle; }> {
    const server = await startFakePostgresServer();
    const lifecycle = await createDefaultApiV1DatabaseLifecycle({
        database: {
            mode: 'postgres',
            url: server.url,
            schemaInitialization: 'disabled',
            pubSub: 'postgres',
            applicationPool: { maxConnections: 5, idleTimeoutSeconds: 20, statementTimeoutMs: 20_000, idleInTransactionTimeoutMs: 10_000 },
            listenerPool: { maxConnections: 1, idleTimeoutSeconds: 0 }
        },
        pgliteEvidence: { mode: 'disabled', pollIntervalMs: 25 },
        statementCensus: undefined
    });
    stops.push(lifecycle.close, server.stop);
    return { server, lifecycle };
}

async function waitForPoolConnectionsOnly(server: FakePostgresServer): Promise<void> {
    await waitUntil('the question to close its connection', () => server.openConnectionCount() === POOL_CONNECTIONS);
}
