import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { isRtcTopologyDeliveryStatementTimeout } from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-validation.ts';

import defaults from '../../resources/configuration/defaults-config.json' with { type: 'json' };
import { createDefaultApiV1DatabaseLifecycle, type ApiV1DatabaseLifecycle } from '../../src/db/api-v1-database-lifecycle.ts';

/** API requests must not pay compilation cost on any pooled connection, even when a plan estimate is high. */
test.skipIf(process.env['RALLAR_POSTGRES_INTEGRATION'] !== '1')(
    'every API PostgreSQL application connection enforces a 20-second statement limit with JIT off',
    async () => {
        const lifecycle = await createApplicationPool(3);
        const ready = Promise.withResolvers<void>();
        const acquisitionDeadline = setTimeout(() => {
            ready.reject(new Error('The application pool did not acquire three connections within five seconds'));
        }, 5_000);
        let acquired = 0;
        try {
            const requests = Array.from({ length: 3 }, () =>
                lifecycle.database.begin(async (transaction) => {
                    // Keep each transaction open until all concurrent requests own a connection.
                    acquired += 1;
                    if (acquired === 3) {
                        ready.resolve();
                    }
                    await ready.promise;
                    const [connection] = await transaction<{ pid: number; jit: string; timeout: string; }[]>`
                        select pg_backend_pid() as pid, current_setting('jit') as jit, current_setting('statement_timeout') as timeout
                    `;
                    await transaction`set local jit_above_cost = 0`;
                    const explanation = await transaction<{ 'QUERY PLAN': string; }[]>`
                        explain (analyze, format text) select sum(value) from generate_series(1, 1000) value
                    `;
                    return { ...connection, plan: explanation.map((row) => row['QUERY PLAN']).join('\n') };
                }));
            const [connections] = await Promise.all([Promise.all(requests), ready.promise]);

            assert.equal(new Set(connections.map((connection) => connection.pid)).size, 3);
            for (const connection of connections) {
                assert.equal(connection.jit, 'off');
                assert.equal(connection.timeout, '20s');
                assert.match(connection.plan, /Execution Time:/u);
                assert.doesNotMatch(connection.plan, /^JIT:/mu);
            }
            const [result] = await lifecycle.database<{ total: number; }[]>`select 2 + 3 as total`;
            assert.equal(result.total, 5);
        }
        finally {
            clearTimeout(acquisitionDeadline);
            ready.resolve();
            await lifecycle.close();
        }
    }
);

test.skipIf(process.env['RALLAR_POSTGRES_INTEGRATION'] !== '1')(
    'a timed-out write rolls back its transaction and leaves the same pooled connection usable',
    async () => {
        const lifecycle = await createApplicationPool(1);
        const sql = lifecycle.database;
        try {
            const [before] = await sql<{ pid: number; }[]>`select pg_backend_pid() as pid`;
            await sql`create temporary table timeout_probe (value integer)`;

            await assert.rejects(
                sql.begin(async (transaction) => {
                    await transaction`insert into timeout_probe values (1)`;
                    await transaction`insert into timeout_probe select 2 from pg_sleep(25)`;
                }),
                isRtcTopologyDeliveryStatementTimeout
            );

            await sql`insert into timeout_probe values (3)`;
            const rows = await sql<{ pid: number; value: number; }[]>`
                select pg_backend_pid() as pid, value from timeout_probe
            `;
            assert.deepEqual([...rows], [{ pid: before.pid, value: 3 }]);
        }
        finally {
            await lifecycle.close();
        }
    },
    35_000
);

async function createApplicationPool(maxConnections: number): Promise<ApiV1DatabaseLifecycle> {
    const url = process.env['DATABASE_URL'];
    if (!url) {
        throw new Error('DATABASE_URL is required for PostgreSQL integration tests');
    }
    return await createDefaultApiV1DatabaseLifecycle({
        database: {
            mode: 'postgres',
            url,
            schemaInitialization: 'disabled',
            pubSub: 'postgres',
            applicationPool: { ...defaults.database.applicationPool, maxConnections },
            listenerPool: defaults.database.listenerPool
        },
        pgliteEvidence: { mode: 'disabled', pollIntervalMs: 25 },
        statementCensus: undefined
    });
}
