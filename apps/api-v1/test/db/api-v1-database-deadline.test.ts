import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

import { PSqlFragment } from '@shared-server/postgres/p-sql-fragment.ts';
import { readPostgresSnapshot } from '@shared-server/postgres/read-postgres-snapshot.ts';

import { createDefaultApiV1DatabaseLifecycle } from '../../src/db/api-v1-database-lifecycle.ts';

test.skipIf(process.env['RALLAR_POSTGRES_INTEGRATION'] !== '1')(
    'pool acquisition, statements and savepoints consume one deadline without poisoning the next borrower',
    async () => {
        const url = process.env['DATABASE_URL'];
        assert.ok(url);
        const lifecycle = await createDefaultApiV1DatabaseLifecycle({
            database: {
                mode: 'postgres',
                operationTimeoutMs: 600,
                url,
                schemaInitialization: 'disabled',
                pubSub: 'postgres',
                applicationPool: { maxConnections: 1, idleTimeoutSeconds: 20 },
                listenerPool: { maxConnections: 1, idleTimeoutSeconds: 0 }
            },
            pgliteEvidence: { mode: 'disabled', pollIntervalMs: 25 },
            statementCensus: undefined
        });
        const sql = lifecycle.database;
        try {
            const statement = PSqlFragment.of`select current_setting('statement_timeout') as budget`
                .toPlannedPerExecution().toStatement();
            const [planned] = await sql.begin(async (transaction) => transaction<{ budget: string; }[]>(...statement));
            assert.match(planned.budget, /^\d+ms$/u);
            await sql`create temporary table deadline_probe(id int)`;
            const acquired = Promise.withResolvers<void>();
            const holder = sql.begin(async () => {
                acquired.resolve();
                await wait(350);
            });
            await acquired.promise;
            await Promise.all([
                holder,
                assert.rejects(sql`insert into deadline_probe select 1 from pg_sleep(0.4)`, {
                    name: 'PostgresDeadlineError', outcome: 'aborted'
                })
            ]);
            await assert.rejects(sql.begin(async (transaction) => {
                await transaction`insert into deadline_probe values (2)`;
                await transaction`select pg_sleep(0.35)`;
                await transaction.begin(async (nested) => {
                    await nested`select pg_sleep(0.4)`;
                });
            }), { name: 'PostgresDeadlineError', outcome: 'aborted' });
            await assert.rejects(sql`select pg_sleep(1)`, { name: 'PostgresDeadlineError', outcome: 'aborted' });
            const [check] = await sql<{ count: number; }[]>`select count(*)::int as count from deadline_probe`;
            assert.equal(check.count, 0);
            await sql`create function pg_temp.pause_commit() returns trigger language plpgsql as $$
                begin
                    perform pg_sleep(1.45);
                    return new;
                end
            $$`;
            await sql`create constraint trigger pause_commit after insert on deadline_probe
                deferrable initially deferred for each row execute function pg_temp.pause_commit()`;
            await assert.rejects(sql`insert into deadline_probe values (3)`, {
                name: 'PostgresDeadlineError', outcome: 'unknown'
            });
            // The sole connection is still committing. This write must never run after dequeue.
            await assert.rejects(sql`delete from deadline_probe`, {
                name: 'PostgresDeadlineError', outcome: 'aborted'
            });
            const [late] = await readPostgresSnapshot(sql, async (transaction) =>
                await transaction<{ id: number; }[]>`select id from deadline_probe`
            );
            assert.equal(late.id, 3);
        }
        finally {
            await lifecycle.close();
        }
    },
    10_000
);
