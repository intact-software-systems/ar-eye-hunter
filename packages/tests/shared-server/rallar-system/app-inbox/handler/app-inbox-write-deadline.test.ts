import { expect, it, onTestFinished } from 'vitest';

import { computeAppInboxCompletion } from '@shared-server/rallar-system/app-inbox/handler/app-inbox-completion-computation.ts';
import { AppInboxTransactionWriter } from '@shared-server/rallar-system/app-inbox/handler/app-inbox-transaction-writer.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import { createResourceInboxTestStorage, seedResourceInboxRow } from '../../../queuebox/resource-inbox-test-storage.ts';
import { createAtomicHarness } from '../test-support/app-inbox-transaction-test-runtime.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../test-support/test-app-inbox-finished-retention.ts';

it('rolls back the domain write and receipt when PostgreSQL has reached the deadline before the application clock', async () => {
    const storage = await createResourceInboxTestStorage('conditional_commit');
    onTestFinished(() => storage.close());
    const { sql } = storage;
    const { entry, context } = createAtomicHarness();
    const key = await seedResourceInboxRow(sql, {
        resourceId: entry.key.resourceId,
        status: EntityStatus.RESERVED,
        attempts: entry.dequeueAudit.attempts,
        startedAgoSeconds: 1
    });
    const attempt = { ...context, entry: { ...entry, key } };
    const [clock] = await sql<{ now: number; }[]>`select floor(extract(epoch from clock_timestamp()) * 1000)::double precision as now`;
    const writer = new AppInboxTransactionWriter(
        { database: sql, nowEpochMs: () => clock.now - 1_000 },
        { serviceId: 'conditional_commit', finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS }
    );
    const completion = computeAppInboxCompletion({
        ...writer.readCompletionFacts(attempt),
        validBeforeEpochMs: clock.now,
        status: EntityStatus.COMPLETED,
        durableResult: 'accepted'
    });
    await sql`create table grants_for_test (id integer primary key)`;
    await expect(writer.writeComputedMutation(attempt, completion, async (transaction) => {
        await transaction`insert into grants_for_test values (1)`;
    })).rejects.toBeInstanceOf(RuntimeStateWriteConflictError);
    expect(await sql`select id from grants_for_test`).toEqual([]);
    expect(await sql`select ri_status from resource_inbox`).toEqual([{ ri_status: 'RESERVED' }]);
    expect(await sql`select ris_status from resource_inbox_results`).toEqual([]);
});
