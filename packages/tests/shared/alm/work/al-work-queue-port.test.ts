import { Temporal } from '@js-temporal/polyfill';
import { createLimitedALWorkLeaseRecovery } from '@shared/alm/work/al-work-lease-recovery.ts';
import { computeALWorkRenewalOutliveMs, createALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';
import type { ALWorkClaim } from '@shared/alm/work/al-work-queue-port.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { IndexedDbQueueWriteConflictError } from '@shared/queuebox/indexed-db-queue-write-conflict-error.ts';
import { EntityStatus, toKeyAsString, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';
import { newWorkEntry } from './al-work-test-entries.ts';

afterEach(() => {
    vi.restoreAllMocks();
});

describe('ALWorkQueuePort', () => {
    it('claims new work, decides retry once, and refunds a not-ready release', async () => {
        let now = 10_000;
        const queue = new InMemoryQueueBox(
            undefined,
            () => Temporal.Instant.fromEpochMilliseconds(now)
        );
        const port = createALWorkQueuePort({
            queue,
            workTypes: new Set(['AL_TEST']),
            leaseMs: 5_000,
            nowMs: () => now,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        });
        await port.retainIfAbsent(newWorkEntry('AL_TEST', 'w-1'));

        const [claim] = await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set() });
        expect(claim.attempts).toBe(1);
        expect(claim.leaseUntilMs).toBe(15_000);

        await port.releaseAll([{ claim: claim, outcome: { status: 'not-ready', readyAtMs: now + 2_000 } }]);
        const notReady = await port.readEntry(claim.entry.key);
        expect(notReady?.status).toBe(EntityStatus.RETRY);
        expect(notReady?.dequeueAudit.attempts).toBe(0);

        now += 2_000;
        const [second] = await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set() });
        await port.releaseAll([{ claim: second, outcome: { status: 'retry' } }]);
        const retried = await port.readEntry(second.entry.key);
        expect(retried?.status).toBe(EntityStatus.RETRY);
        expect(retried?.dequeueAudit.attempts).toBe(1);
    });

    it.each([
        { readyAfterMs: 1_249, nextAfterMs: 1_249 },
        { readyAfterMs: 1_251, nextAfterMs: 1_250 }
    ])('schedules not-ready work $readyAfterMs ms out no later than its deadline 1,250 ms out', async ({ readyAfterMs, nextAfterMs }) => {
        const now = Temporal.Now.instant().epochMilliseconds;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createALWorkQueuePort({
            queue,
            workTypes: new Set(['AL_TEST']),
            leaseMs: 5_000,
            nowMs: () => now,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        });
        const entry = newWorkEntry('AL_TEST', 'w-deadline');
        await port.retainIfAbsent({
            ...entry,
            audit: { ...entry.audit, expiryTs: Temporal.Instant.fromEpochMilliseconds(now + 1_250) }
        });
        const [claim] = await port.claim({ maxCount: 1, observedEntries: undefined, heldTypes: new Set() });

        await port.releaseAll([{ claim: claim!, outcome: { status: 'not-ready', readyAtMs: now + readyAfterMs } }]);

        const released = await port.readEntry(claim!.entry.key);
        expect(released?.dequeueAudit.nextTs?.epochMilliseconds).toBe(now + nextAfterMs);
        expect(released?.dequeueAudit.attempts).toBe(0);
    });

    it('leases from the reservation the queue stamped, not from the claiming clock', async () => {
        // 9_998.5 ms: behind the port's clock and sub-millisecond, so a JS-clock lease and a
        // truncating one both differ from the readiness a reserved row reports.
        const queueNow = Temporal.Instant.fromEpochNanoseconds(9_998_500_000n);
        const queue = new InMemoryQueueBox(undefined, () => queueNow);
        const port = createALWorkQueuePort({
            queue,
            workTypes: new Set(['AL_TEST']),
            leaseMs: 5_000,
            nowMs: () => 10_000,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        });
        await port.retainIfAbsent(newWorkEntry('AL_TEST', 'w-lease'));

        const [claim] = await port.claim({ maxCount: 1, observedEntries: undefined, heldTypes: new Set() });

        const startTs = claim.entry.dequeueAudit.startTs;
        expect(startTs?.epochNanoseconds).toBe(9_998_500_000n);
        expect(claim.leaseUntilMs).toBe(
            Number(startTs?.round({ smallestUnit: 'millisecond', roundingMode: 'ceil' }).epochMilliseconds) + 5_000
        );
        expect(claim.leaseUntilMs).toBe(14_999);
    });

    it('renews every lease still held as observed in one queue write, from the store\'s clock, asks each row to outlive the lease by half a lease, and leaves a lost one out', async () => {
        let queueNowMs = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(queueNowMs));
        const port = createALWorkQueuePort({
            queue,
            workTypes: new Set(['AL_TEST']),
            leaseMs: 5_000,
            nowMs: () => 1_000,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        });
        await port.retainIfAbsent(newWorkEntry('AL_TEST', 'w-kept'));
        await port.retainIfAbsent(newWorkEntry('AL_TEST', 'w-lost'));
        const claims = await port.claim({ maxCount: 2, observedEntries: undefined, heldTypes: new Set() });
        const lost = claims.find((claim) => claim.entry.key.contextId === 'w-lost')!;
        await port.releaseAll([{ claim: lost, outcome: { status: 'completed' } }]);
        const renewals: { readonly rows: number; readonly outliveMs: number; }[] = [];
        const renewReservations = queue.renewReservations.bind(queue);
        queue.renewReservations = async (observed, outliveTs) => {
            renewals.push({ rows: observed.length, outliveMs: outliveTs.total({ unit: 'milliseconds' }) });
            return await renewReservations(observed, outliveTs);
        };

        queueNowMs = 12_500;
        const renewed = await port.renewAll(claims);

        const kept = renewed.get(toKeyAsString(newWorkEntry('AL_TEST', 'w-kept').key));
        expect({
            renewals,
            keys: [...renewed.keys()],
            startedAtMs: kept?.entry.dequeueAudit.startTs?.epochMilliseconds,
            leaseUntilMs: kept?.leaseUntilMs,
            stored: (await port.readEntry(kept!.entry.key))?.dequeueAudit.startTs?.epochMilliseconds
        }).toEqual({
            // The row must outlive the new lease by half a lease (ruling 10); the lease itself stays one lease.
            renewals: [{ rows: 2, outliveMs: 7_500 }],
            keys: [toKeyAsString(newWorkEntry('AL_TEST', 'w-kept').key)],
            startedAtMs: 12_500,
            leaseUntilMs: 17_500,
            stored: 12_500
        });
    });

    it('asks the queue for nothing when it renews no lease', async () => {
        const queue = new InMemoryQueueBox();
        const renewals: number[] = [];
        queue.renewReservations = async (observed) => {
            renewals.push(observed.length);
            return new Map();
        };
        const port = createALWorkQueuePort({
            queue,
            workTypes: new Set(['AL_TEST']),
            leaseMs: 5_000,
            nowMs: Date.now,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        });

        expect({ renewed: (await port.renewAll([])).size, renewals }).toEqual({ renewed: 0, renewals: [] });
    });

    it('renews a recovered claim as recovered and a claim of pending work as not recovered', async () => {
        let now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createLimitedTestPort(queue, () => now);
        await port.retainIfAbsent(newWorkEntry('AL_TEST', 'pending'));
        await port.retainIfAbsent(newReservedWorkEntry('crashed', { startMs: 0, attempts: 1 }));
        const claims = await port.claim({ maxCount: 2, observedEntries: undefined, heldTypes: new Set() });

        now = 12_500;
        const renewed = await port.renewAll(claims);

        const recoveredOf = (leases: Iterable<{ readonly entry: ResourceEntry; readonly recovered: boolean; }>) =>
            Object.fromEntries([...leases].map((lease) => [lease.entry.key.contextId, lease.recovered]));
        expect({ claimed: recoveredOf(claims), renewed: recoveredOf(renewed.values()) }).toEqual({
            claimed: { crashed: true, pending: false },
            renewed: { crashed: true, pending: false }
        });
    });

    it('rounds an odd lease\'s half-lease recovery margin up, so the row outlives the lease by at least half of it', () => {
        expect(computeALWorkRenewalOutliveMs(5_001)).toBe(7_502);
    });

    it('completes and rejects work and tolerates a lost reservation', async () => {
        let now = 10_000;
        const queue = new InMemoryQueueBox(
            undefined,
            () => Temporal.Instant.fromEpochMilliseconds(now)
        );
        const port = createALWorkQueuePort({
            queue,
            workTypes: new Set(['AL_TEST']),
            leaseMs: 5_000,
            nowMs: () => now,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        });
        await port.retainIfAbsent(newWorkEntry('AL_TEST', 'w-2'));
        await port.retainIfAbsent(newWorkEntry('AL_TEST', 'w-3'));
        const claims = await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set() });

        await port.releaseAll([{ claim: claims[0], outcome: { status: 'completed' } }]);
        await port.releaseAll([{ claim: claims[1], outcome: { status: 'non-retryable' } }]);
        expect((await port.readEntry(claims[0].entry.key))?.status).toBe(EntityStatus.COMPLETED);
        expect((await port.readEntry(claims[1].entry.key))?.status).toBe(
            EntityStatus.NON_RETRYABLE
        );
        await expect(port.releaseAll([{ claim: claims[0], outcome: { status: 'completed' } }])).resolves.toBeUndefined();
    });

    it('drops the one reservation another owner recovered and writes the rest of the batch', async () => {
        const now = 10_000;
        const queue = new InMemoryQueueBox(
            undefined,
            () => Temporal.Instant.fromEpochMilliseconds(now)
        );
        const port = createALWorkQueuePort({
            queue,
            workTypes: new Set(['AL_TEST']),
            leaseMs: 5_000,
            nowMs: () => now,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        });
        for (const effectId of ['batch-first', 'batch-lost', 'batch-last']) {
            await port.retainIfAbsent(newWorkEntry('AL_TEST', effectId));
        }
        const claims = await port.claim({ maxCount: 3, observedEntries: undefined, heldTypes: new Set() });
        const lost = claims[1];
        // Another owner recovers the middle reservation and finalizes it before this batch flushes.
        await queue.releaseEntries([{ entry: lost.entry, disposition: { status: EntityStatus.FAILED, delayMs: null } }]);

        await port.releaseAll(claims.map((claim) => ({ claim, outcome: { status: 'completed' } as const })));

        expect((await port.readEntry(claims[0].entry.key))?.status).toBe(EntityStatus.COMPLETED);
        expect((await port.readEntry(claims[2].entry.key))?.status).toBe(EntityStatus.COMPLETED);
        expect((await port.readEntry(lost.entry.key))?.status).toBe(EntityStatus.FAILED);
    });

    it('degrades a write-conflicting batch to serial releases and surfaces only that conflict', async () => {
        const now = 10_000;
        const queue = new InMemoryQueueBox(
            undefined,
            () => Temporal.Instant.fromEpochMilliseconds(now)
        );
        const port = createALWorkQueuePort({
            queue,
            workTypes: new Set(['AL_TEST']),
            leaseMs: 5_000,
            nowMs: () => now,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        });
        for (const effectId of ['conflict-first', 'conflict-middle', 'conflict-last']) {
            await port.retainIfAbsent(newWorkEntry('AL_TEST', effectId));
        }
        const claims = byEffectId(await port.claim({ maxCount: 3, observedEntries: undefined, heldTypes: new Set() }));
        const releaseEntries = queue.releaseEntries.bind(queue);
        const conflict = new IndexedDbQueueWriteConflictError('Queue row changed under the release');
        // The middle row's conditional write loses, which fails the batched attempt as a whole and
        // then fails again on its own serial attempt.
        vi.spyOn(queue, 'releaseEntries').mockImplementation(async (releases) => {
            if (
                releases.length > 1 ||
                releases.some((release) => release.entry.key.contextId === 'conflict-middle')
            ) {
                throw conflict;
            }
            return await releaseEntries(releases);
        });

        await expect(port.releaseAll([
            { claim: claims.get('conflict-first')!, outcome: { status: 'completed' } },
            { claim: claims.get('conflict-middle')!, outcome: { status: 'completed' } },
            { claim: claims.get('conflict-last')!, outcome: { status: 'completed' } }
        ])).rejects.toBe(conflict);

        expect((await port.readEntry(claims.get('conflict-first')!.entry.key))?.status)
            .toBe(EntityStatus.COMPLETED);
        expect((await port.readEntry(claims.get('conflict-last')!.entry.key))?.status)
            .toBe(EntityStatus.COMPLETED);
        expect((await port.readEntry(claims.get('conflict-middle')!.entry.key))?.status)
            .toBe(EntityStatus.RESERVED);
    });

    it('computes a batched retry delay per claim, exactly as a one-claim batch does', async () => {
        const now = 10_000;
        const queue = new InMemoryQueueBox(
            undefined,
            () => Temporal.Instant.fromEpochMilliseconds(now)
        );
        const port = createALWorkQueuePort({
            queue,
            workTypes: new Set(['AL_TEST']),
            leaseMs: 5_000,
            nowMs: () => now,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        });
        for (const effectId of ['solo', 'batched', 'filler']) {
            const entry = newWorkEntry('AL_TEST', effectId);
            await port.retainIfAbsent({ ...entry, dequeueAudit: { ...entry.dequeueAudit, attempts: 1 } });
        }
        const claims = byEffectId(await port.claim({ maxCount: 3, observedEntries: undefined, heldTypes: new Set() }));
        expect(claims.get('solo')!.attempts).toBe(2);

        await port.releaseAll([{ claim: claims.get('solo')!, outcome: { status: 'retry' } }]);
        await port.releaseAll([
            { claim: claims.get('batched')!, outcome: { status: 'retry' } },
            { claim: claims.get('filler')!, outcome: { status: 'completed' } }
        ]);

        const solo = await port.readEntry(claims.get('solo')!.entry.key);
        const batched = await port.readEntry(claims.get('batched')!.entry.key);
        expect(batched?.status).toBe(EntityStatus.RETRY);
        expect(toRetryDelayMs(batched!)).toBe(toRetryDelayMs(solo!));
    });

    it('merges and caps readPage across every configured type, then resumes past a drained type', async () => {
        const now = 10_000;
        const queue = new InMemoryQueueBox(
            undefined,
            () => Temporal.Instant.fromEpochMilliseconds(now)
        );
        const port = createALWorkQueuePort({
            queue,
            workTypes: new Set(['AL_TEST_A', 'AL_TEST_B']),
            leaseMs: 5_000,
            nowMs: () => now,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        });
        await port.retainIfAbsent(newWorkEntry('AL_TEST_A', 'a-1'));
        await port.retainIfAbsent(newWorkEntry('AL_TEST_A', 'a-2'));
        await port.retainIfAbsent(newWorkEntry('AL_TEST_B', 'b-1'));
        await port.retainIfAbsent(newWorkEntry('AL_TEST_B', 'b-2'));

        const full = await port.readPage({ status: EntityStatus.NEW, maxToRead: 10, cursor: null });
        expect(full.entries).toHaveLength(4);
        expect(full.nextCursor).toBeNull();
        expect(full.entries.map((entry) => entry.typeId).sort()).toEqual([
            'AL_TEST_A',
            'AL_TEST_A',
            'AL_TEST_B',
            'AL_TEST_B'
        ]);

        const capped = await port.readPage({ status: EntityStatus.NEW, maxToRead: 3, cursor: null });
        expect(capped.entries).toHaveLength(3);
        expect(capped.entries.filter((entry) => entry.typeId === 'AL_TEST_A')).toHaveLength(2);
        expect(capped.entries.filter((entry) => entry.typeId === 'AL_TEST_B')).toHaveLength(1);
        expect(capped.nextCursor?.typeId).toBe('AL_TEST_B');

        const resumed = await port.readPage({
            status: EntityStatus.NEW,
            maxToRead: 3,
            cursor: capped.nextCursor
        });
        expect(resumed.entries).toHaveLength(1);
        expect(resumed.entries[0].typeId).toBe('AL_TEST_B');
        expect(resumed.nextCursor).toBeNull();
    });

    it('restarts readPage from the first type when the given cursor names a type no longer configured', async () => {
        const now = 10_000;
        const queue = new InMemoryQueueBox(
            undefined,
            () => Temporal.Instant.fromEpochMilliseconds(now)
        );
        const port = createALWorkQueuePort({
            queue,
            workTypes: new Set(['AL_TEST_A', 'AL_TEST_B']),
            leaseMs: 5_000,
            nowMs: () => now,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        });
        await port.retainIfAbsent(newWorkEntry('AL_TEST_A', 'a-1'));
        await port.retainIfAbsent(newWorkEntry('AL_TEST_B', 'b-1'));

        const staleCursor = { typeId: 'AL_TEST_RETIRED', status: EntityStatus.NEW, position: 'AL_TEST/ns/z' };
        const page = await port.readPage({ status: EntityStatus.NEW, maxToRead: 10, cursor: staleCursor });

        expect(page.entries).toHaveLength(2);
        expect(page.nextCursor).toBeNull();
    });
});

describe('ALWorkQueuePort lease recovery', () => {
    it('sweeps for timed-out leases on its first claim, then at most once per lease of its own clock', async () => {
        let now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createLimitedTestPort(queue, () => now);

        expect(await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set() })).toEqual([]);
        now += 4_999;
        await port.retainIfAbsent(newReservedWorkEntry('crashed', { startMs: now - 6_000, attempts: 1 }));
        expect(await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set() })).toEqual([]);
        now += 1;
        expect(toEffectIds(await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set() }))).toEqual(['crashed']);
    });

    it('recovers a lapsed lease in a claim of one row before the pending row that would fill it', async () => {
        // The sweep's share of a claim is never less than one row, so a one-row claim reads for a lapsed lease first
        // and the pending row waits for the next claim.
        const now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createLimitedTestPort(queue, () => now);
        await port.retainIfAbsent(newWorkEntry('AL_TEST', 'fills-the-page'));
        await port.retainIfAbsent(newReservedWorkEntry('crashed', { startMs: 0, attempts: 1 }));

        expect(toEffectIds(await port.claim({ maxCount: 1, observedEntries: undefined, heldTypes: new Set() }))).toEqual(['crashed']);
        expect(toEffectIds(await port.claim({ maxCount: 1, observedEntries: undefined, heldTypes: new Set() }))).toEqual(['fills-the-page']);
    });

    it('recovers a lapsed lease although pending work would fill the whole claim', async () => {
        // Pins a lapsed lease waiting for as long as a backlog lasts: the sweep read only for the room pending work
        // left, and a full page of pending work left none. Five pending rows against a claim of four keep the page
        // full for two claims, and the lease must come back with the first.
        const now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createLimitedTestPort(queue, () => now);
        for (const effectId of ['pending-1', 'pending-2', 'pending-3', 'pending-4', 'pending-5']) {
            await port.retainIfAbsent(newWorkEntry('AL_TEST', effectId));
        }
        await port.retainIfAbsent(newReservedWorkEntry('crashed', { startMs: 0, attempts: 1 }));

        expect(toEffectIds(await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set() }))).toEqual([
            'pending-1',
            'pending-2',
            'pending-3',
            'crashed'
        ]);
        expect(toEffectIds(await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set() }))).toEqual([
            'pending-4',
            'pending-5'
        ]);
    });

    it('reads once more for lapsed leases when the first sweep filled its share and the claim has room', async () => {
        // Pins the quarter by its effect: of a claim of eight the first sweep reads for two leases, pending work takes
        // its three rows, and the second sweep reads for the three places left. A first sweep that read for the
        // whole claim would return eight leases and no pending row; without the second read the claim would end at
        // five rows. Eight leases stand beside the three pending rows, so neither sweep runs short of leases.
        const now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createLimitedTestPort(queue, () => now);
        for (const effectId of Array.from({ length: 8 }, (_, index) => `crashed-${index + 1}`)) {
            await port.retainIfAbsent(newReservedWorkEntry(effectId, { startMs: 0, attempts: 1 }));
        }
        for (const effectId of ['pending-1', 'pending-2', 'pending-3']) {
            await port.retainIfAbsent(newWorkEntry('AL_TEST', effectId));
        }

        expect(toEffectIds(await port.claim({ maxCount: 8, observedEntries: undefined, heldTypes: new Set() }))).toEqual([
            'pending-1',
            'pending-2',
            'pending-3',
            'crashed-1',
            'crashed-2',
            'crashed-3',
            'crashed-4',
            'crashed-5'
        ]);
    });

    it('makes no timeout sweep for an observed claim that observed no reservation, and spends no allowance on it', async () => {
        // Pins a sweep that could recover nothing: an observed sweep takes only observed reservations, so with none
        // observed it was a store call that came back empty and closed the window for a lease. The lapsed lease is
        // not among the observations; both claims share one instant, so only an unspent allowance recovers it.
        const now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createLimitedTestPort(queue, () => now);
        const observed = await port.retainIfAbsent(newWorkEntry('AL_TEST', 'observed-new'));
        await port.retainIfAbsent(newReservedWorkEntry('crashed', { startMs: 0, attempts: 1 }));
        const reservations = recordQueueReservations(queue);

        expect(toEffectIds(await port.claim({ maxCount: 4, observedEntries: [observed], heldTypes: new Set() }))).toEqual(['observed-new']);
        expect(reservations).toEqual(['pending-claim']);

        expect(toEffectIds(await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set() }))).toEqual(['crashed']);
    });

    it('recovers an observed lapsed lease beside the observed pending work', async () => {
        // The inbound owner claims what its page read observed, lapsed reservations among it.
        const now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createLimitedTestPort(queue, () => now);
        const pending = await port.retainIfAbsent(newWorkEntry('AL_TEST', 'observed-new'));
        const lapsed = await port.retainIfAbsent(newReservedWorkEntry('crashed', { startMs: 0, attempts: 1 }));

        expect(toEffectIds(await port.claim({ maxCount: 4, observedEntries: [pending, lapsed], heldTypes: new Set() }))).toEqual([
            'observed-new',
            'crashed'
        ]);
    });

    it('claims an observed row only as new or retrying work, and spends no timeout allowance when the row moved on', async () => {
        const now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createLimitedTestPort(queue, () => now);
        const observed = await port.retainIfAbsent(newWorkEntry('AL_TEST', 'promoted'));
        // The observed claim itself moves the row on: a `claim` here would sweep first and spend the allowance.
        expect(toEffectIds(await port.claimObserved([observed]))).toEqual(['promoted']);
        await port.retainIfAbsent(newReservedWorkEntry('crashed', { startMs: 0, attempts: 1 }));

        expect(await port.claimObserved([observed])).toEqual([]);
        // Still inside the first lease: only an allowance the observed claim left unspent recovers the row.
        expect(toEffectIds(await port.claim({ maxCount: 1, observedEntries: undefined, heldTypes: new Set() }))).toEqual(['crashed']);
    });

    it('finalizes exhausted reservations on its first batch, then at most once per lease of its own clock', async () => {
        let now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createLimitedTestPort(queue, () => now);
        await port.retainIfAbsent(newReservedWorkEntry('exhausted-first', { startMs: 0, attempts: 20 }));

        const finalized = await port.finalizeExhausted(4);
        expect(toEffectIds(finalized)).toEqual(['exhausted-first']);
        await port.releaseAll(finalized.map((claim) => ({ claim, outcome: { status: 'non-retryable' } as const })));
        await port.retainIfAbsent(newReservedWorkEntry('exhausted-second', { startMs: 0, attempts: 20 }));
        expect(await port.finalizeExhausted(4)).toEqual([]);
        now = 10_000 + 4_999;
        expect(await port.finalizeExhausted(4)).toEqual([]);
        now = 10_000 + 5_000;
        expect(toEffectIds(await port.finalizeExhausted(4))).toEqual(['exhausted-second']);
    });

    it('keeps sweeping for timed-out leases while each sweep fills the rows it read for', async () => {
        const now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createLimitedTestPort(queue, () => now);
        for (const effectId of ['crashed-1', 'crashed-2']) {
            await port.retainIfAbsent(newReservedWorkEntry(effectId, { startMs: 0, attempts: 1 }));
        }

        expect(toEffectIds(await port.claim({ maxCount: 1, observedEntries: undefined, heldTypes: new Set() }))).toEqual(['crashed-1']);
        expect(toEffectIds(await port.claim({ maxCount: 1, observedEntries: undefined, heldTypes: new Set() }))).toEqual(['crashed-2']);
        // This sweep comes back with room to spare, so it closes the window for the lease.
        expect(await port.claim({ maxCount: 1, observedEntries: undefined, heldTypes: new Set() })).toEqual([]);
        await port.retainIfAbsent(newReservedWorkEntry('crashed-3', { startMs: 0, attempts: 1 }));
        expect(await port.claim({ maxCount: 1, observedEntries: undefined, heldTypes: new Set() })).toEqual([]);
    });

    it('keeps finalizing exhausted reservations while each sweep fills its page', async () => {
        const now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createLimitedTestPort(queue, () => now);
        for (const effectId of ['exhausted-1', 'exhausted-2']) {
            await port.retainIfAbsent(newReservedWorkEntry(effectId, { startMs: 0, attempts: 20 }));
        }

        for (const expected of ['exhausted-1', 'exhausted-2']) {
            const finalized = await port.finalizeExhausted(1);
            expect(toEffectIds(finalized)).toEqual([expected]);
            await port.releaseAll(finalized.map((claim) => ({ claim, outcome: { status: 'non-retryable' } as const })));
        }
        // This sweep comes back with room to spare, so it closes the window for the lease.
        expect(await port.finalizeExhausted(1)).toEqual([]);
        await port.retainIfAbsent(newReservedWorkEntry('exhausted-3', { startMs: 0, attempts: 20 }));
        expect(await port.finalizeExhausted(1)).toEqual([]);
    });

    it('keeps claiming and sweeping when its clock steps back behind the limiters it built', async () => {
        let now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createLimitedTestPort(queue, () => now);
        now = 8_000;
        await port.retainIfAbsent(newWorkEntry('AL_TEST', 'after-the-step'));
        await port.retainIfAbsent(newReservedWorkEntry('crashed', { startMs: 0, attempts: 1 }));

        expect(await port.finalizeExhausted(4)).toEqual([]);
        expect(toEffectIds(await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set() }))).toEqual([
            'after-the-step',
            'crashed'
        ]);
    });

    it('sweeps on every claim and every batch when configured to', async () => {
        const now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createALWorkQueuePort({
            queue,
            workTypes: new Set(['AL_TEST']),
            leaseMs: 5_000,
            nowMs: () => now,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        });

        for (let batch = 0; batch < 3; batch += 1) {
            await port.retainIfAbsent(newReservedWorkEntry(`exhausted-${batch}`, { startMs: 0, attempts: 20 }));
            await port.retainIfAbsent(newReservedWorkEntry(`crashed-${batch}`, { startMs: 0, attempts: 1 }));
            expect(toEffectIds(await port.finalizeExhausted(4))).toEqual([`exhausted-${batch}`]);
            expect(toEffectIds(await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set() }))).toEqual([`crashed-${batch}`]);
        }
    });
});

describe('ALWorkQueuePort held work types', () => {
    it('leaves a held type out of the claim and the timeout sweep while it claims the other type', async () => {
        // Pins a gated type's rows being claimed with every batch that ran for other work: the owner could only
        // release each as not ready, a claim and a release per gated row per batch. One due row and one lapsed lease
        // of the held type sit beside a due row of the free type, so both the pending claim and the sweep are asked.
        const now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createHeldTypeTestPort(queue, () => now);
        const heldDue = await port.retainIfAbsent(newWorkEntry(HELD_TYPE, 'held-due'));
        const heldLapsed = await port.retainIfAbsent(newHeldReservedWorkEntry('held-lapsed'));
        await port.retainIfAbsent(newWorkEntry('AL_TEST', 'free-due'));

        const claims = await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set([HELD_TYPE]) });

        expect(toEffectIds(claims)).toEqual(['free-due']);
        expect(await port.readEntry(heldDue.key)).toMatchObject({ status: EntityStatus.NEW, dequeueAudit: { attempts: 0 } });
        expect(await port.readEntry(heldLapsed.key)).toMatchObject({
            status: EntityStatus.RESERVED,
            dequeueAudit: { attempts: 1 }
        });
    });

    it('spends no timeout allowance on a sweep that left a held type out', async () => {
        // Pins a held type's lapsed lease waiting a whole lease more once its gate opens: a sweep that could not read
        // the held type comes back with room to spare, which would close the window. Both claims share one instant, so
        // only an allowance the held sweep left unspent recovers the lease.
        const now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createHeldTypeTestPort(queue, () => now);
        await port.retainIfAbsent(newHeldReservedWorkEntry('held-lapsed'));

        expect(await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set([HELD_TYPE]) })).toEqual([]);
        expect(toEffectIds(await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set() })))
            .toEqual(['held-lapsed']);
    });

    it('asks the queue for nothing when every work type is held', async () => {
        // Pins a claim over no type reaching the store: an empty type set is a round trip that can select nothing.
        const now = 10_000;
        const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(now));
        const port = createHeldTypeTestPort(queue, () => now);
        await port.retainIfAbsent(newWorkEntry(HELD_TYPE, 'held-due'));
        const reservations = recordQueueReservations(queue);

        expect(await port.claim({ maxCount: 4, observedEntries: undefined, heldTypes: new Set(['AL_TEST', HELD_TYPE]) }))
            .toEqual([]);

        expect(reservations).toEqual([]);
    });
});

/**
 * The reservations a claim asks of the store, in order. A read that selects nothing leaves no row to tell it by, so
 * the tests that pin a claim keeping a read from the store record the store's side of it.
 */
function recordQueueReservations(queue: InMemoryQueueBox): readonly ('pending-claim' | 'timeout-sweep')[] {
    const recorded: ('pending-claim' | 'timeout-sweep')[] = [];
    const reserveEntries = queue.reserveEntries.bind(queue);
    vi.spyOn(queue, 'reserveEntries').mockImplementation(async (request) => {
        recorded.push('pending-claim');
        return await reserveEntries(request);
    });
    const reserveTimeoutEntries = queue.reserveTimeoutEntries.bind(queue);
    vi.spyOn(queue, 'reserveTimeoutEntries').mockImplementation(async (request) => {
        recorded.push('timeout-sweep');
        return await reserveTimeoutEntries(request);
    });
    return recorded;
}

const HELD_TYPE = 'AL_TEST_HELD';

/** An owner of two work types on limited lease recovery, as the outbound lane owns its own type and a gated one. */
function createHeldTypeTestPort(queue: InMemoryQueueBox, nowMs: () => number) {
    return createALWorkQueuePort({
        queue,
        workTypes: new Set(['AL_TEST', HELD_TYPE]),
        leaseMs: 5_000,
        nowMs,
        random: () => 0.5,
        leaseRecovery: createLimitedALWorkLeaseRecovery(5_000, nowMs())
    });
}

/** A lease of the held type that ended long ago, after one attempt. */
function newHeldReservedWorkEntry(effectId: string): ResourceEntry {
    return { ...newReservedWorkEntry(effectId, { startMs: 0, attempts: 1 }), typeId: HELD_TYPE };
}

function createLimitedTestPort(queue: InMemoryQueueBox, nowMs: () => number) {
    return createALWorkQueuePort({
        queue,
        workTypes: new Set(['AL_TEST']),
        leaseMs: 5_000,
        nowMs,
        random: () => 0.5,
        leaseRecovery: createLimitedALWorkLeaseRecovery(5_000, nowMs())
    });
}

/** A reservation an owner took at `startMs` and never released, as a crashed owner leaves it. */
function newReservedWorkEntry(effectId: string, input: { startMs: number; attempts: number; }): ResourceEntry {
    const entry = newWorkEntry('AL_TEST', effectId);
    return {
        ...entry,
        status: EntityStatus.RESERVED,
        dequeueAudit: {
            ...entry.dequeueAudit,
            attempts: input.attempts,
            startTs: Temporal.Instant.fromEpochMilliseconds(input.startMs)
        }
    };
}

function toEffectIds(claims: readonly ALWorkClaim[]): string[] {
    return claims.map((claim) => claim.entry.key.contextId);
}

function byEffectId(claims: readonly ALWorkClaim[]): Map<string, ALWorkClaim> {
    return new Map(claims.map((claim) => [claim.entry.key.contextId, claim]));
}

function toRetryDelayMs(entry: ResourceEntry): number {
    return entry.dequeueAudit.endTs!.until(entry.dequeueAudit.nextTs!).total({ unit: 'milliseconds' });
}
