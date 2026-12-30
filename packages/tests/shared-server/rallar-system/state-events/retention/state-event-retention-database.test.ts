import { Temporal } from '@js-temporal/polyfill';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { createAppInboxRetryFinalizer } from '@shared-server/rallar-system/app-inbox/app-inbox-retry-finalization.ts';
import { PSqlStateEventRetentionRepository } from '@shared-server/rallar-system/state-events/retention/p-sql-state-event-retention-repository.ts';
import { StateEventRetentionInboxService } from '@shared-server/rallar-system/state-events/retention/state-event-retention-inbox-service.ts';
import type { StateEventRetention } from '@shared-server/rallar-system/state-events/retention/state-event-retention.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createResourceInboxTestStorage, type ResourceInboxTestStorage } from '../../../queuebox/resource-inbox-test-storage.ts';
import { createAppInboxTestResilience } from '../../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { TEST_STATE_EVENT_RETENTION_LIMITS as LIMITS } from './test-state-event-retention-limits.ts';

interface SeededEvents {
    readonly table: StateEventRetention.Table;
    readonly prefix: string;
    readonly eventType: string;
    readonly occurredAtEpochMs: number;
    readonly count: number;
}

let storage: ResourceInboxTestStorage;
let nowEpochMs: number;
beforeEach(async () => {
    storage = await createResourceInboxTestStorage('state_event_retention', 4);
    nowEpochMs = Date.now();
});
afterEach(async () => {
    await storage.close();
});

type RetentionEvents = StateEventRetentionInboxService.Dependencies['events'];

/** What one API process runs: its own queue reader and handler on the shared database. */
function createProcess(events: RetentionEvents = new PSqlStateEventRetentionRepository(storage.sql)) {
    const resources = createPSqlResourceInboxRepository(storage.sql, () => new Date(nowEpochMs));
    const reader = new InboxQueueReader(
        new PSqlQueueBox(resources, () => Temporal.Instant.fromEpochMilliseconds(nowEpochMs)),
        {
            newLaneConcurrency: 1,
            nowEpochMs: () => nowEpochMs,
            onRetryExhausted: createAppInboxRetryFinalizer({
                database: storage.sql,
                finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS
            })
        }
    );
    const results = new ResourceInboxResultsRepository(storage.sql);
    const inbox = new StateEventRetentionInboxService({
        inboxQueueReader: reader,
        resourceInboxRepository: resources.entries,
        resourceInboxResultsRepository: results,
        database: storage.sql,
        events
    }, {
        serviceId: 'state-event-retention-test',
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        limits: LIMITS,
        timing: undefined,
        options: { nowEpochMs: () => nowEpochMs },
        wakeOwningQueue: () => {}
    });
    const runQueue = () => reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
    return { inbox, results, runQueue };
}

async function seedEvents(input: SeededEvents): Promise<void> {
    const { prefix, eventType, occurredAtEpochMs, count } = input;
    if (input.table === 'group') {
        await storage.sql`
            insert into group_state_events
            select 'app', 'workspace', 'room', ${prefix}::text || n, ${eventType}, n, ${occurredAtEpochMs}, '{}'
            from generate_series(1, ${count}::int) n`;
        return;
    }
    await storage.sql`
        insert into client_state_events
        select 'app', 'workspace', 'player', ${prefix}::text || n, ${eventType}, n, ${occurredAtEpochMs}, null, null, '{}'
        from generate_series(1, ${count}::int) n`;
}

async function readEventCounts(table: StateEventRetention.Table): Promise<Record<string, number>> {
    const rows = table === 'group'
        ? await storage.sql<{ prefix: string; count: number; }[]>`
            select rtrim(event_id, '0123456789') as prefix, count(*)::int as count from group_state_events group by 1`
        : await storage.sql<{ prefix: string; count: number; }[]>`
            select rtrim(event_id, '0123456789') as prefix, count(*)::int as count from client_state_events group by 1`;
    return Object.fromEntries(rows.map((row) => [row.prefix, row.count]));
}

describe('state event retention through the AppInbox', () => {
    it.each(['group', 'client'] as const)('removes from the %s table exactly what is past its own limit, and keeps the result', async (table) => {
        const other = table === 'group' ? 'client' : 'group';
        await seedEvents({ table, prefix: 'old-history-', eventType: 'session-connected', occurredAtEpochMs: nowEpochMs - LIMITS.historyMs - 1, count: 2 });
        await seedEvents({ table, prefix: 'kept-history-', eventType: 'session-connected', occurredAtEpochMs: nowEpochMs - LIMITS.historyMs, count: 3 });
        await seedEvents({ table, prefix: 'old-heartbeat-', eventType: 'session-heartbeat', occurredAtEpochMs: nowEpochMs - LIMITS.heartbeatMs - 1, count: 4 });
        await seedEvents({ table, prefix: 'kept-heartbeat-', eventType: 'session-heartbeat', occurredAtEpochMs: nowEpochMs - LIMITS.heartbeatMs, count: 5 });
        await seedEvents({ table: other, prefix: 'other-', eventType: 'session-heartbeat', occurredAtEpochMs: 0, count: 1 });

        const { inbox, results, runQueue } = createProcess();
        const command = { table, observedAtEpochMs: nowEpochMs };
        const entry = await inbox.enqueue(command);
        await runQueue();

        const result = await results.findByKey(entry.key);
        expect(result?.status).toBe(EntityStatus.COMPLETED);
        expect(JSON.parse(result?.resource ?? 'null')).toEqual({ ...command, expiredEventCount: 6 });
        expect(await readEventCounts(table)).toEqual({ 'kept-history-': 3, 'kept-heartbeat-': 5 });
        expect(await readEventCounts(other)).toEqual({ 'other-': 1 });
    }, 30_000);

    it('takes one page a command, history first, and the next command goes on', async () => {
        await seedEvents({ table: 'group', prefix: 'heartbeat-', eventType: 'session-heartbeat', occurredAtEpochMs: 1, count: 1_200 });
        await seedEvents({ table: 'group', prefix: 'history-', eventType: 'member-left', occurredAtEpochMs: 1, count: 100 });
        const { inbox, runQueue } = createProcess();

        await inbox.enqueue({ table: 'group', observedAtEpochMs: nowEpochMs });
        await runQueue();
        expect(await readEventCounts('group')).toEqual({ 'heartbeat-': 300 });

        await inbox.enqueue({ table: 'group', observedAtEpochMs: nowEpochMs + 60_000 });
        await runQueue();
        expect(await readEventCounts('group')).toEqual({});
    }, 30_000);

    it('keeps one command when three processes name the same minute', async () => {
        await seedEvents({ table: 'group', prefix: 'heartbeat-', eventType: 'session-heartbeat', occurredAtEpochMs: 1, count: 2_500 });
        const processes = [createProcess(), createProcess(), createProcess()];
        await Promise.all(processes.map(({ inbox }) => inbox.enqueue({ table: 'group', observedAtEpochMs: nowEpochMs })));
        await Promise.all(processes.map(({ runQueue }) => runQueue()));
        expect(await readEventCounts('group')).toEqual({ 'heartbeat-': 1_500 });
    }, 30_000);

    it('lets two commands that read the same page both finish', async () => {
        await seedEvents({ table: 'group', prefix: 'heartbeat-', eventType: 'session-heartbeat', occurredAtEpochMs: 1, count: 500 });
        const repository = new PSqlStateEventRetentionRepository(storage.sql);
        const page = await repository.readExpiredEvents('group', { historyEpochMs: 2, heartbeatEpochMs: 2 });
        const events: RetentionEvents = {
            readExpiredEvents: async () => page,
            deleteEvents: (transaction, deletion) => repository.deleteEvents(transaction, deletion)
        };
        const first = createProcess(events);
        const second = createProcess(events);
        const entries = [
            await first.inbox.enqueue({ table: 'group', observedAtEpochMs: nowEpochMs }),
            await second.inbox.enqueue({ table: 'group', observedAtEpochMs: nowEpochMs + 60_000 })
        ];
        await Promise.all([first.runQueue(), second.runQueue()]);
        await Promise.all([first.runQueue(), second.runQueue()]);
        for (const entry of entries) {
            expect((await first.results.findByKey(entry.key))?.status).toBe(EntityStatus.COMPLETED);
        }
        expect(await readEventCounts('group')).toEqual({});
    }, 30_000);

    it('puts the rows back when the transaction fails, and a fresh attempt removes them', async () => {
        await seedEvents({ table: 'client', prefix: 'heartbeat-', eventType: 'session-heartbeat', occurredAtEpochMs: 1, count: 3 });
        const repository = new PSqlStateEventRetentionRepository(storage.sql);
        const pageSizes: number[] = [];
        const { inbox, results, runQueue } = createProcess({
            readExpiredEvents: async (table, cutoffs) => {
                const page = await repository.readExpiredEvents(table, cutoffs);
                pageSizes.push(page.length);
                return page;
            },
            deleteEvents: async (transaction, deletion) => {
                await repository.deleteEvents(transaction, deletion);
                if (pageSizes.length === 1) {
                    throw Object.assign(new Error('serialization failure'), { code: '40001' });
                }
            }
        });
        const entry = await inbox.enqueue({ table: 'client', observedAtEpochMs: nowEpochMs });
        await runQueue();
        await runQueue();
        expect(pageSizes).toEqual([3, 3]);
        expect(await readEventCounts('client')).toEqual({});
        expect((await results.findByKey(entry.key))?.status).toBe(EntityStatus.COMPLETED);
    }, 30_000);
});
