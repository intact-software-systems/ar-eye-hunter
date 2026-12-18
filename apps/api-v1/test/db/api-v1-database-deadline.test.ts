import { Temporal } from '@js-temporal/polyfill';
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

import { PSqlFragment } from '@shared-server/postgres/p-sql-fragment.ts';
import { PostgresDeadlineError } from '@shared-server/postgres/postgres-deadline-error.ts';
import { readPostgresSnapshot } from '@shared-server/postgres/read-postgres-snapshot.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { writeResourceInboxReservationFinish } from '@shared-server/queuebox/postgres/resource-inbox-reservation-write.ts';
import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { classifyAppInboxError } from '@shared-server/rallar-system/app-inbox/app-inbox-error-classification.ts';
import { CLIENT_STATE_APP_INBOX_TOPIC } from '@shared-server/rallar-system/app-inbox/app-inbox-topics.ts';
import { newALRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';
import { ResourceInboxLostReservationError } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createDefaultApiV1DatabaseLifecycle, type ApiV1DatabaseLifecycle } from '../../src/db/api-v1-database-lifecycle.ts';

test.skipIf(process.env['RALLAR_POSTGRES_INTEGRATION'] !== '1')(
    'pool acquisition, statements and savepoints consume one deadline without poisoning the next borrower',
    async () => {
        const lifecycle = await startDeadlineDatabase();
        const sql = lifecycle.database;
        try {
            const statement = PSqlFragment.of`select current_setting('statement_timeout') as budget`
                .toPlannedPerExecution().toStatement();
            const [single] = await sql<{ budget: string; }[]>(...statement);
            assert.match(single.budget, /^\d+ms$/u);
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

test.skipIf(process.env['RALLAR_POSTGRES_INTEGRATION'] !== '1')(
    'a retry release after an ambiguous AppInbox commit cannot overwrite the completed reservation',
    async () => {
        const lifecycle = await startDeadlineDatabase();
        const sql = lifecycle.database;
        try {
            await sql`create temporary table resource_inbox (like resource_inbox including indexes)`;
            await sql`alter table pg_temp.resource_inbox alter column ri_row_id add generated always as identity`;
            const inbox = createPSqlResourceInboxRepository(sql, () => new Date());
            const queue = new PSqlQueueBox(inbox, Temporal.Now.instant);
            const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
            const requestId = crypto.randomUUID();
            const { key } = await reader.enqueueIfAbsent(newALUntargetedMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'deadline',
                route: newALRoute(CLIENT_STATE_APP_INBOX_TOPIC, 'deadline-client', requestId),
                typeId: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
                resource: { requestId }
            }));
            const enqueued = await inbox.entries.findByKey(key);
            assert.ok(enqueued);
            const entry = (await inbox.reservations.reserveEntry(enqueued)).right;
            assert.ok(entry);
            await sql`create function pg_temp.pause_finish() returns trigger language plpgsql as $$
                begin
                    perform pg_sleep(0.8);
                    return new;
                end
            $$`;
            await sql`create constraint trigger pause_finish after update on pg_temp.resource_inbox
                deferrable initially deferred for each row execute function pg_temp.pause_finish()`;
            await assert.rejects(sql.begin(async (transaction) => {
                const finished = await writeResourceInboxReservationFinish(transaction, {
                    key,
                    expectedAttempts: entry.dequeueAudit.attempts,
                    status: EntityStatus.COMPLETED,
                    completedAt: new Date()
                });
                assert.equal(finished, true);
            }), (error: unknown) => {
                assert.ok(error instanceof PostgresDeadlineError);
                assert.equal(error.outcome, 'unknown');
                assert.equal(classifyAppInboxError(error).kind, 'retryable');
                return true;
            });
            await assert.rejects(queue.releaseEntries([{
                entry,
                disposition: { status: EntityStatus.RETRY, delayMs: 1 }
            }]), ResourceInboxLostReservationError);
            const completed = await inbox.entries.findAnyByKey(key);
            assert.ok(completed);
            assert.equal(completed.status, EntityStatus.COMPLETED);
            assert.equal(completed.dequeueAudit.attempts, 1);
        }
        finally {
            await lifecycle.close();
        }
    }
);

async function startDeadlineDatabase(): Promise<ApiV1DatabaseLifecycle> {
    const url = process.env['DATABASE_URL'];
    assert.ok(url);
    return await createDefaultApiV1DatabaseLifecycle({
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
}
