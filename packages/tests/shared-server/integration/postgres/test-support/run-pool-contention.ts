import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

import { readPostgresSnapshot } from '../../../../../shared-server/postgres/read-postgres-snapshot.ts';
import { toPSqlSql } from './postgres-sql-adapter.ts';

const url = process.env.DATABASE_URL;
if (!url) {
    throw new Error('DATABASE_URL required for PostgreSQL probe');
}
// The full API can collect unreferenced diagnostics channels before loading the PostgreSQL driver.
assert.ok('Bun' in globalThis);
const runtime = globalThis.Bun;
assert.ok(runtime && typeof runtime === 'object' && 'gc' in runtime && typeof runtime.gc === 'function');
runtime.gc(true);
const { default: postgres } = await import('postgres');
const sql = postgres(url, { max: 1 });
try {
    await sql`select 1`;
    const held = await sql.reserve();
    const competing = sql`select 'private-query' as value`.execute();
    try {
        await delay(0);
        assert.equal(sql.stats.waiting, 1);
        assert.equal(sql.stats.leased, 1);
        await held`select pg_sleep(0.1)`;
    }
    finally {
        held.release();
    }
    await competing;
    const occupied = await sql.reserve();
    const waiting = sql.reserve();
    await delay(100);
    occupied.release();
    const assigned = await waiting;
    try {
        await assigned`select pg_sleep(0.1)`;
    }
    finally {
        assigned.release();
    }
    const blocker = await sql.reserve();
    const snapshot = readPostgresSnapshot(toPSqlSql(sql), async (tx) => {
        await tx`select pg_sleep(0.1)`;
    });
    const aborted = sql.begin(async () => {
        const until = performance.now() + 100;
        while (performance.now() < until) {
            // Isolate a synchronous callback stall while the connection is held.
        }
        throw new Error('private-query');
    });
    await delay(100);
    blocker.release();
    await snapshot;
    await assert.rejects(aborted, /private-query/);
}
finally {
    await sql.end();
}
