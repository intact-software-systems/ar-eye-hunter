import { Temporal } from '@js-temporal/polyfill';
import {
    afterAll,
    beforeAll,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import type { ResourceInboxReleaseDisposition } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type PostgresSql
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import {
    deletePostgresRunRows,
    NO_POSTGRES_RUN_ROWS,
    readPostgresRunRowCounts
} from './test-support/delete-postgres-run-rows.ts';

const RUN_ID = `queuebox-retry-database-clock-${crypto.randomUUID()}`;
/** How far the API process's clock stands from the database's: far beyond any retry delay below. */
const APP_CLOCK_SKEW_MS = 10 * 60_000;
/** Long enough to cover the release, the timing read and the first claim on a loaded runner; far short of the skew. */
const RETRY_DELAY_MS = 5_000;
/** Long enough for a slow machine to claim the row once it is due, far short of the skew. */
const DUE_CLAIM_WAIT_MS = RETRY_DELAY_MS + 5_000;
const RETRY: ResourceInboxReleaseDisposition = { status: EntityStatus.RETRY, delayMs: RETRY_DELAY_MS };
/** How long a due retry waits before the fairness lane takes it ahead of the RETRY lane. */
const STALE_DUE_THRESHOLD_MS = 5_000;
const CASE_TIMEOUT_MS = 30_000;

/** The row's due time and end against the database's clock when it is read. */
interface StoredRetryTiming {
    readonly dueInUs: bigint;
    readonly endToDueUs: bigint;
    readonly endedAgoUs: bigint;
}

// A retry's due time is compared with PostgreSQL's `now()` by every claim, so it is written from that clock too: an API
// process whose clock is ahead would otherwise retry late by its lead, and one behind would retry early by its lag.
describe.skipIf(process.env.RALLAR_POSTGRES_INTEGRATION !== '1')('PostgreSQL queue retries on the database\'s clock', () => {
    let sql: PostgresSql | undefined;

    beforeAll(async () => {
        sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
    });

    afterAll(async () => {
        if (sql !== undefined) {
            try {
                await deletePostgresRunRows(sql, RUN_ID);
                expect(await readPostgresRunRowCounts(sql, RUN_ID)).toEqual(NO_POSTGRES_RUN_ROWS);
            }
            finally {
                await sql.end();
            }
        }
    });

    it.each([
        ['ahead of', APP_CLOCK_SKEW_MS],
        ['behind', -APP_CLOCK_SKEW_MS]
    ])('makes a released retry due its delay after the database\'s clock with the application clock %s it', async (_label, skewMs) => {
        const queue = createSkewedQueue(sql!, skewMs);
        const reserved = await enqueueAndReserve(queue, `release-${skewMs}`);

        const released = await queue.releaseEntries([{ entry: reserved, disposition: RETRY }]);

        expect(released.get(reserved.key)?.status).toBe(EntityStatus.RETRY);
        expectDueWithinDelay(await readStoredRetryTiming(sql!, reserved), RETRY_DELAY_MS);
        await expectClaimedOnlyOnceDue(queue, reserved);
    }, CASE_TIMEOUT_MS);

    it.each([
        ['ahead of', APP_CLOCK_SKEW_MS],
        ['behind', -APP_CLOCK_SKEW_MS]
    ])('makes a requeued remote delivery failure due its delay after the database\'s clock with the process clock %s it', async (_label, skewMs) => {
        const queue = createSkewedQueue(sql!, 0);
        const reserved = await enqueueAndReserve(queue, `requeue-${skewMs}`);
        skewProcessClock(skewMs);

        const requeued = await queue.resourceInbox.reservations.requeueObservedDeliveryFailure(reserved, RETRY);

        expect(requeued?.status).toBe(EntityStatus.RETRY);
        expectDueWithinDelay(await readStoredRetryTiming(sql!, reserved), RETRY_DELAY_MS);
        await expectClaimedOnlyOnceDue(queue, reserved);
    }, CASE_TIMEOUT_MS);

    it.each([
        ['ahead of', APP_CLOCK_SKEW_MS],
        ['behind', -APP_CLOCK_SKEW_MS]
    ])('takes a retry as overdue only its threshold after its due time on the database\'s clock with the application clock %s it', async (_label, skewMs) => {
        const queue = createSkewedQueue(sql!, skewMs);
        const reserved = await enqueueAndReserve(queue, `fairness-${skewMs}`);
        await queue.releaseEntries([{ entry: reserved, disposition: { status: EntityStatus.RETRY, delayMs: 1 } }]);

        expect(await reserveOverdueOfType(queue, reserved.typeId)).toBeUndefined();
        await expect.poll(
            async () => (await reserveOverdueOfType(queue, reserved.typeId))?.key,
            { timeout: STALE_DUE_THRESHOLD_MS + 5_000, interval: 100 }
        ).toEqual(reserved.key);
    }, CASE_TIMEOUT_MS);

    it('caps a not-ready retry\'s due time at its row\'s expiry', async () => {
        const queue = createSkewedQueue(sql!, 0);
        const reserved = await enqueueAndReserve(queue, 'not-ready-cap', { seconds: 60 });

        const released = await queue.releaseEntries([{
            entry: reserved,
            disposition: { status: EntityStatus.RETRY, delayMs: 10 * 60_000, reason: 'not-ready' }
        }]);

        expect(released.get(reserved.key)?.dequeueAudit.nextTs?.toString()).toBe(reserved.audit.expiryTs.toString());
        expect(released.get(reserved.key)?.dequeueAudit.attempts).toBe(reserved.dequeueAudit.attempts - 1);
    });

    it('keeps a not-ready retry whose readiness passed before its release due at that instant', async () => {
        const queue = createSkewedQueue(sql!, 0);
        const reserved = await enqueueAndReserve(queue, 'not-ready-passed');

        await queue.releaseEntries([{
            entry: reserved,
            disposition: { status: EntityStatus.RETRY, delayMs: -RETRY_DELAY_MS, reason: 'not-ready' }
        }]);

        expect((await readStoredRetryTiming(sql!, reserved)).endToDueUs).toBe(BigInt(-RETRY_DELAY_MS) * 1_000n);
        expect((await reserveOfType(queue, reserved.typeId, EntityStatus.RETRY))?.key).toEqual(reserved.key);
    });
});

/** A queue whose API clock is `skewMs` off the database's; zero reads the process clock as it is. */
function createSkewedQueue(sql: PostgresSql, skewMs: number): PSqlQueueBox {
    const now = (): Temporal.Instant => Temporal.Now.instant().add({ milliseconds: skewMs });
    return new PSqlQueueBox(
        createPSqlResourceInboxRepository(sql, () => new Date(now().epochMilliseconds)),
        now
    );
}

/** Moves only `Date`, so `new Date()` reads the skewed time while timers keep running. */
function skewProcessClock(skewMs: number): void {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + skewMs, shouldAdvanceTime: true });
    onTestFinished(() => {
        vi.useRealTimers();
    });
}

/** One fresh row of its own type and the run's context, claimed once; its expiry is far off unless the case gives one. */
async function enqueueAndReserve(
    queue: PSqlQueueBox,
    name: string,
    expiresIn: Temporal.DurationLike = { hours: 1 }
): Promise<ResourceEntry> {
    const typeId = crypto.randomUUID();
    const createdAt = Temporal.Now.instant().round({ smallestUnit: 'microsecond', roundingMode: 'halfEven' });
    await queue.enqueue({
        key: { topicId: 'retry-database-clock', contextId: `${RUN_ID}-${name}`, resourceId: name },
        typeId,
        resource: `retry ${name}`,
        status: EntityStatus.NEW,
        audit: {
            date: Temporal.PlainTime.from('12:00:00'),
            createdBy: 'sender',
            createdTs: createdAt.toZonedDateTimeISO('UTC').toPlainDateTime(),
            expiryTs: createdAt.add(Temporal.Duration.from(expiresIn))
        },
        dequeueAudit: { attempts: 0 }
    });
    const reserved = await reserveOfType(queue, typeId, EntityStatus.NEW);
    expect(reserved).toBeDefined();
    return reserved!;
}

async function reserveOfType(
    queue: PSqlQueueBox,
    typeId: string,
    status: EntityStatus
): Promise<ResourceEntry | undefined> {
    const reserved = await queue.reserveEntries({
        typeIds: new Set([typeId]),
        statusIds: new Set([status]),
        reservationInput: 1
    });
    return [...reserved.values()][0];
}

/** The fairness lane's claim, as the dequeuer makes it. */
async function reserveOverdueOfType(queue: PSqlQueueBox, typeId: string): Promise<ResourceEntry | undefined> {
    const selected = await queue.reserveOverdueRetryEntries(new Set([typeId]), STALE_DUE_THRESHOLD_MS, 1);
    return [...selected.values()][0]?.entry;
}

/** Not claimable while the database's clock is before its due time, and claimed soon after. */
async function expectClaimedOnlyOnceDue(queue: PSqlQueueBox, reserved: ResourceEntry): Promise<void> {
    expect(await reserveOfType(queue, reserved.typeId, EntityStatus.RETRY)).toBeUndefined();
    await expect.poll(
        async () => (await reserveOfType(queue, reserved.typeId, EntityStatus.RETRY))?.key,
        { timeout: DUE_CLAIM_WAIT_MS, interval: 100 }
    ).toEqual(reserved.key);
}

function expectDueWithinDelay(timing: StoredRetryTiming, delayMs: number): void {
    const delayUs = BigInt(delayMs) * 1_000n;
    expect(timing.endToDueUs).toBe(delayUs);
    expect(timing.endedAgoUs).toBeGreaterThanOrEqual(0n);
    expect(timing.dueInUs).toBeGreaterThan(0n);
    expect(timing.dueInUs).toBeLessThanOrEqual(delayUs);
}

async function readStoredRetryTiming(sql: PostgresSql, entry: ResourceEntry): Promise<StoredRetryTiming> {
    const [row] = await sql<{ due_in_us: string; end_to_due_us: string; ended_ago_us: string; }[]>`
        select trunc(extract(epoch from (next_ts - (now() at time zone 'UTC'))) * 1000000)::bigint::text as due_in_us,
               trunc(extract(epoch from (next_ts - end_ts)) * 1000000)::bigint::text as end_to_due_us,
               trunc(extract(epoch from ((now() at time zone 'UTC') - end_ts)) * 1000000)::bigint::text as ended_ago_us
        from resource_inbox
        where ri_topic_id = ${entry.key.topicId}
          and ri_resource_id = ${entry.key.resourceId}
          and fk_ext_bank_id = ${entry.key.contextId}
    `;
    if (row === undefined) {
        throw new Error('The released row is missing');
    }
    return {
        dueInUs: BigInt(row.due_in_us),
        endToDueUs: BigInt(row.end_to_due_us),
        endedAgoUs: BigInt(row.ended_ago_us)
    };
}
