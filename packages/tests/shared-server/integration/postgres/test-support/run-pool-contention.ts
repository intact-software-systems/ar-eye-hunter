import assert from 'node:assert/strict';
import { tracingChannel, type ChannelListener } from 'node:diagnostics_channel';
import { setTimeout as delay } from 'node:timers/promises';

import { PSqlFragment } from '../../../../../shared-server/postgres/p-sql-fragment.ts';
import { readPostgresSnapshot } from '../../../../../shared-server/postgres/read-postgres-snapshot.ts';
import { computeRuntimeStateConditionalWrite } from '../../../../../shared-server/runtime-state/compute-runtime-state-conditional-write.ts';
import { writeRuntimeStateConditional } from '../../../../../shared-server/runtime-state/postgres/write-runtime-state-conditional.ts';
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
    assert.equal(sql.stats.waiting, 2);
    const queuedReserve = sql.reserve();
    await delay(0);
    const first = sql`select 2`.execute();
    const second = sql`select 3`.execute();
    await delay(0);
    assert.equal(sql.stats.waiting, 5);
    blocker.release();
    await snapshot;
    await assert.rejects(aborted, /private-query/);
    (await queuedReserve).release();
    await Promise.all([first, second]);
    await toPSqlSql(sql).begin(async (tx) => {
        await tx`create temporary table runtime_state_store (
            store_namespace text, store_key text, store_value text, expire_at_ts timestamptz,
            updated_ts timestamptz, revision bigint, primary key (store_namespace, store_key)
        ) on commit drop`;
        const row = { namespace: 'probe', key: 'key', value: 'private-query', expireAtTimestamp: Date.now() + 60000 };
        await writeRuntimeStateConditional(tx, computeRuntimeStateConditionalWrite({ ...row, operation: 'insert' }));
        await writeRuntimeStateConditional(
            tx,
            computeRuntimeStateConditionalWrite({
                ...row,
                operation: 'update',
                expectedRevision: 0
            })
        );
        const planned = PSqlFragment.of`select pg_sleep(0.05), 'private-query'`.toPlannedPerExecution();
        await tx(...planned.toStatement());
    });
    // Inject a missing driver timestamp in a real transaction to check loss accounting.
    const channel = tracingChannel('postgres:query').start;
    const omitQueued: ChannelListener = (trace) => {
        if (trace && typeof trace === 'object' && 'queued' in trace) {
            trace.queued = null;
        }
    };
    await sql.begin(async (tx) => {
        channel.subscribe(omitQueued);
        try {
            await tx`select 1`;
        }
        finally {
            channel.unsubscribe(omitQueued);
        }
    });
    if (process.env.RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID) {
        const busy = sql`select pg_sleep(0.15)`.execute();
        await delay(0);
        assert.equal(sql.stats.idle, 0);
        assert.equal(sql.stats.leased, 0);
        const transaction = sql.begin(async () => {});
        await delay(0);
        assert.equal(sql.stats.waiting, 1);
        const follower = sql`select 4`.execute();
        await delay(0);
        assert.equal(sql.stats.waiting, 2);
        await Promise.all([busy, transaction, follower]);
    }
}
finally {
    await sql.end();
}
