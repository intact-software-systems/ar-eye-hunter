import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { AL_WORK_CLAIM_HOLD_CEILING_MS, ALWorkClaimLeases } from '@shared/alm/work/al-work-claim-leases.ts';
import { AL_WORK_READINESS_MEMORY_MS, ALWorkLoop, type ALWorkBatchDiagnostics } from '@shared/alm/work/al-work-loop.ts';
import { createALWorkQueuePort, type ALWorkClaim, type ALWorkLease, type ALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';
import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus, toKeyAsString, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { createManualTimers } from '../../resilience/manual-timers.ts';
import { createEngine, newWorkEntry, readTestALWorkReadyAtMs, toTestALWorkReadySelection } from './al-work-test-entries.ts';

const AL_TEST_TYPES: ReadonlySet<string> = new Set(['AL_TEST']);
const LEASE_MS = 10_000;
const HALF_LEASE_MS = LEASE_MS / 2;

/** How one claim's run answers: at once, after its gate opens, or retained until its gate opens. */
type ClaimAnswer = 'completed' | 'gated' | 'retained';

interface RenewalHarnessInput {
    readonly answers: Readonly<Record<string, ClaimAnswer>>;
    /** Moves the work clock while the claim of that row runs, with no timer running on the way. */
    readonly skipWhileRunning?: Readonly<Record<string, number>>;
    /** The row the exhaustion sweep of the first batch reserves for finalization. */
    readonly finalized?: string;
    /** Holds the answer of each renewal, after the store renewed, until `answerRenewal()`. */
    readonly holdRenewalAnswer?: boolean;
    /** Starts every batch's claims as one group that throws before any runs. */
    readonly throwingGroup?: boolean;
    /** Each row's expiry, this long after the work clock's start; by default the row's own. */
    readonly expiresAfterMs?: Readonly<Record<string, number>>;
}

interface RenewalHarness {
    readonly queue: InMemoryQueueBox;
    readonly workLoop: ALWorkLoop;
    /** `run:<row>`, `renew:<rows>` and `release:<rows>`, in the order they happened. */
    readonly log: string[];
    /** The latest claim of each row its batches reserved. */
    readonly claims: ReadonlyMap<string, ALWorkClaim>;
    readonly batches: ALWorkBatchDiagnostics[];
    open(effectId: string): void;
    /** Moves the work clock and the timers, running every timer that falls due on the way. */
    advance(ms: number): Promise<void>;
    /** Runs one batch and resolves at its end. */
    runBatch(): Promise<ALWorkBatchDiagnostics>;
    readRow(effectId: string): Promise<ResourceEntry | undefined>;
    /** Completes the reserved row as another work owner would. */
    completeElsewhere(effectId: string): Promise<void>;
    /** Lets the held renewal answer the loop. */
    answerRenewal(): void;
    /** The timers scheduled and not yet run. */
    pendingTimerCount(): number;
    /** Makes the next batch's selection throw. */
    failNextSelection(): void;
    /** How many selections threw. */
    selectionFailures(): number;
}

describe('a work loop renewing its live claims', () => {
    it('renews every live claim in one call at half the lease after the oldest start, and stops at their release', async () => {
        const harness = await startRenewalHarness({ answers: { a: 'gated', b: 'completed' } });
        const batch = harness.runBatch();
        await expect.poll(() => harness.log).toEqual(['run:a']);
        const claimedAt = (await harness.readRow('a'))?.dequeueAudit.startTs?.epochMilliseconds;

        await harness.advance(HALF_LEASE_MS - 1);
        expect(harness.log).toEqual(['run:a']);
        await harness.advance(1);
        expect(harness.log).toEqual(['run:a', 'renew:a,b']);
        expect((await harness.readRow('a'))?.dequeueAudit.startTs?.epochMilliseconds).toBe(claimedAt! + HALF_LEASE_MS);

        harness.open('a');
        await batch;
        await harness.advance(2 * LEASE_MS);

        expect(harness.log).toEqual(['run:a', 'renew:a,b', 'run:b', 'release:a,b']);
        expect([(await harness.readRow('a'))?.status, (await harness.readRow('b'))?.status])
            .toEqual([EntityStatus.COMPLETED, EntityStatus.COMPLETED]);
    });

    it('renews between the claims of a batch whose timer cannot fire while a claim runs', async () => {
        const harness = await startRenewalHarness({
            answers: { a: 'completed', b: 'completed' },
            skipWhileRunning: { a: HALF_LEASE_MS }
        });

        await harness.runBatch();

        expect(harness.log).toEqual(['run:a', 'renew:a,b', 'run:b', 'release:a,b']);
        expect((await harness.readRow('b'))?.status).toBe(EntityStatus.COMPLETED);
    });

    it('writes nothing between claims while no claim is past half its lease', async () => {
        const harness = await startRenewalHarness({
            answers: { a: 'completed', b: 'completed' },
            skipWhileRunning: { a: HALF_LEASE_MS - 1 }
        });

        await harness.runBatch();

        expect(harness.log).toEqual(['run:a', 'run:b', 'release:a,b']);
    });

    it('skips the claim and the release of a row lost to its renewal, aborts its signal and counts it', async () => {
        const harness = await startRenewalHarness({ answers: { a: 'gated', b: 'completed' } });
        const batch = harness.runBatch();
        await expect.poll(() => harness.log).toEqual(['run:a']);
        const signals = ['a', 'b'].map((effectId) => harness.workLoop.getClaimSignal(newWorkEntry('AL_TEST', effectId).key));

        await harness.completeElsewhere('b');
        await harness.advance(HALF_LEASE_MS);
        expect(signals.map((signal) => signal.aborted)).toEqual([false, true]);
        harness.open('a');
        const ended = await batch;

        expect(harness.log).toEqual(['run:a', 'renew:a,b', 'release:a']);
        expect({ completed: ended.completedCount, lost: ended.lostClaimCount }).toEqual({ completed: 1, lost: 1 });
        expect((await harness.readRow('a'))?.status).toBe(EntityStatus.COMPLETED);
    });

    it('counts a claim lost after it completed as lost only, not as completed', async () => {
        const harness = await startRenewalHarness({ answers: { a: 'completed', b: 'gated' } });
        const batch = harness.runBatch();
        await expect.poll(() => harness.log).toEqual(['run:a', 'run:b']);

        await harness.completeElsewhere('a');
        await harness.advance(HALF_LEASE_MS);
        harness.open('b');
        const ended = await batch;

        expect({ log: harness.log, completed: ended.completedCount, lost: ended.lostClaimCount })
            .toEqual({ log: ['run:a', 'run:b', 'renew:a,b', 'release:b'], completed: 1, lost: 1 });
    });

    it('renews a retained claim until its release lands, and releases it with the renewed row', async () => {
        const harness = await startRenewalHarness({ answers: { a: 'retained' } });
        await harness.runBatch();
        const claimedAt = (await harness.readRow('a'))?.dequeueAudit.startTs?.epochMilliseconds;

        await harness.advance(LEASE_MS);
        harness.open('a');
        await expect.poll(() => harness.log).toContain('release:a');
        await harness.advance(2 * LEASE_MS);

        const row = await harness.readRow('a');
        expect(harness.log).toEqual(['run:a', 'renew:a', 'renew:a', 'release:a']);
        expect({ status: row?.status, startedAtMs: row?.dequeueAudit.startTs?.epochMilliseconds })
            .toEqual({ status: EntityStatus.COMPLETED, startedAtMs: claimedAt! + LEASE_MS });
    });

    it('releases nothing for a retained claim lost to its renewal, and counts it in the next batch', async () => {
        const harness = await startRenewalHarness({ answers: { a: 'retained' } });
        const first = await harness.runBatch();
        const signal = harness.workLoop.getClaimSignal(newWorkEntry('AL_TEST', 'a').key);

        await harness.completeElsewhere('a');
        await harness.advance(HALF_LEASE_MS);
        harness.open('a');
        const next = await harness.runBatch();

        expect(harness.log).toEqual(['run:a', 'renew:a']);
        expect({ aborted: signal.aborted, first: first.lostClaimCount, next: next.lostClaimCount })
            .toEqual({ aborted: true, first: 0, next: 1 });
    });

    it('keeps a lost claim\'s count for the next batch it states when a batch in between states nothing', async () => {
        const harness = await startRenewalHarness({ answers: { a: 'retained' } });
        await harness.runBatch();
        await harness.completeElsewhere('a');
        await harness.advance(HALF_LEASE_MS);
        const failures = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        onTestFinished(() => failures.mockRestore());

        harness.failNextSelection();
        harness.workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
        // Landing behind the batch whose selection throws, this commit owes the batch after it.
        const next = await harness.runBatch();

        expect({ selectionFailures: harness.selectionFailures(), batchesStated: harness.batches.length, lost: next.lostClaimCount })
            .toEqual({ selectionFailures: 1, batchesStated: 2, lost: 1 });
    });

    it('renews the rows its exhaustion sweep reserved for finalization', async () => {
        const harness = await startRenewalHarness({ answers: { a: 'gated' }, finalized: 'x' });
        const batch = harness.runBatch();
        await expect.poll(() => harness.log).toEqual(['run:a']);

        await harness.advance(HALF_LEASE_MS);
        harness.open('a');
        await batch;

        expect(harness.log).toEqual(['run:a', 'renew:x,a', 'release:x,a']);
        expect((await harness.readRow('x'))?.status).toBe(EntityStatus.NON_RETRYABLE);
    });

    it('waits for a renewal in flight before it releases, and the release names the renewed row and lands', async () => {
        const harness = await startRenewalHarness({ answers: { a: 'gated' }, holdRenewalAnswer: true });
        const batch = harness.runBatch();
        await expect.poll(() => harness.log).toEqual(['run:a']);
        const claimedAt = (await harness.readRow('a'))?.dequeueAudit.startTs?.epochMilliseconds;

        // The store has renewed the row; its answer is held, so the release must wait for it.
        const advancing = harness.advance(HALF_LEASE_MS);
        await expect.poll(() => harness.log).toEqual(['run:a', 'renew:a']);
        harness.open('a');
        await new Promise((resolve) => setTimeout(resolve, 20));
        const beforeAnswer = [...harness.log];
        harness.answerRenewal();
        await Promise.all([batch, advancing]);

        const row = await harness.readRow('a');
        expect({
            beforeAnswer,
            log: harness.log,
            status: row?.status,
            startedAtMs: row?.dequeueAudit.startTs?.epochMilliseconds
        }).toEqual({
            beforeAnswer: ['run:a', 'renew:a'],
            log: ['run:a', 'renew:a', 'release:a'],
            status: EntityStatus.COMPLETED,
            startedAtMs: claimedAt! + HALF_LEASE_MS
        });
    });

    it('lets the claims of a batch that threw go unrenewed to their lease end, and leaves no timer after disposal', async () => {
        const harness = await startRenewalHarness({ answers: { a: 'completed' }, throwingGroup: true });
        const failures = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        onTestFinished(() => failures.mockRestore());
        const ended = await harness.runBatch();
        const claimed = await harness.readRow('a');

        await harness.advance(6 * LEASE_MS);
        const row = await harness.readRow('a');
        await harness.workLoop.dispose();

        expect({
            end: ended.end,
            log: harness.log,
            status: row?.status,
            startedAtMs: row?.dequeueAudit.startTs?.epochMilliseconds,
            pendingTimers: harness.pendingTimerCount()
        }).toEqual({
            end: 'failed',
            log: [],
            status: EntityStatus.RESERVED,
            startedAtMs: claimed?.dequeueAudit.startTs?.epochMilliseconds,
            pendingTimers: 0
        });
    });

    it('lets a claim at its hold ceiling lapse: it releases nothing, and a second loop\'s sweep takes its row', async () => {
        const harness = await startRenewalHarness({ answers: { a: 'gated' } });
        const batch = harness.runBatch();
        await expect.poll(() => harness.log).toEqual(['run:a']);
        const signal = harness.workLoop.getClaimSignal(newWorkEntry('AL_TEST', 'a').key);

        await harness.advance(AL_WORK_CLAIM_HOLD_CEILING_MS - HALF_LEASE_MS);
        harness.open('a');
        const ended = await batch;
        await harness.workLoop.dispose();
        const lapsed = await harness.readRow('a');
        // The row's last renewal, at the ceiling less a lease, ends its lease at the ceiling.
        await harness.advance(HALF_LEASE_MS + 1);
        const second = createALWorkQueuePort({
            queue: harness.queue,
            workTypes: AL_TEST_TYPES,
            leaseMs: LEASE_MS,
            nowMs: () => lapsed!.dequeueAudit.startTs!.epochMilliseconds + LEASE_MS + 1,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        });
        const swept = await second.claim({ maxCount: 1, observedEntries: undefined, heldTypes: new Set() });

        expect({
            renewals: harness.log.filter((entry) => entry.startsWith('renew:')).length,
            released: harness.log.some((entry) => entry.startsWith('release:')),
            aborted: signal.aborted,
            lost: ended.lostClaimCount,
            lapsed: lapsed?.status,
            swept: swept.map((claim) => ({ row: claim.entry.key.contextId, attempts: claim.attempts }))
        }).toEqual({
            renewals: AL_WORK_CLAIM_HOLD_CEILING_MS / HALF_LEASE_MS - 2,
            released: false,
            aborted: true,
            lost: 1,
            lapsed: EntityStatus.RESERVED,
            swept: [{ row: 'a', attempts: 2 }]
        });
    });

    // A renewal is refused once its lease end plus half a lease reaches the row's expiry (ruling 10): with the row
    // ending at 22 s the renewal at 5 s is the last (5 + 15 < 22) and the one at 10 s is refused (10 + 15 >= 22). With
    // the row ending at 80 s the store would refuse only at 65 s, so the ceiling's lapse at 55 s comes first.
    it.each([
        { bound: 'its row\'s expiry', expiresAfterMs: 2 * LEASE_MS + 2_000, lapsedAtMs: 2 * HALF_LEASE_MS },
        {
            bound: 'the hold ceiling',
            expiresAfterMs: AL_WORK_CLAIM_HOLD_CEILING_MS + 2 * LEASE_MS,
            lapsedAtMs: AL_WORK_CLAIM_HOLD_CEILING_MS - HALF_LEASE_MS
        }
    ])(
        'lets a claim lapse at the renewal past $bound, whichever comes first, and a second loop sweeps the row before it expires',
        async ({ expiresAfterMs, lapsedAtMs }) => {
            const harness = await startRenewalHarness({ answers: { a: 'gated' }, expiresAfterMs: { a: expiresAfterMs } });
            const batch = harness.runBatch();
            await expect.poll(() => harness.log).toEqual(['run:a']);
            const signal = harness.workLoop.getClaimSignal(newWorkEntry('AL_TEST', 'a').key);

            await harness.advance(lapsedAtMs - 1);
            const beforeLapse = signal.aborted;
            await harness.advance(1);
            harness.open('a');
            const ended = await batch;
            await harness.workLoop.dispose();
            const lapsed = await harness.readRow('a');
            // The row's last lease ends half a lease after the lapse, before the row's own end.
            await harness.advance(HALF_LEASE_MS + 1);
            const second = createALWorkQueuePort({
                queue: harness.queue,
                workTypes: AL_TEST_TYPES,
                leaseMs: LEASE_MS,
                nowMs: Date.now,
                random: () => 0.5,
                leaseRecovery: { kind: 'every-batch' }
            });
            const swept = await second.claim({ maxCount: 1, observedEntries: undefined, heldTypes: new Set() });

            expect({
                beforeLapse,
                aborted: signal.aborted,
                renewals: harness.log.filter((entry) => entry.startsWith('renew:')).length,
                lost: ended.lostClaimCount,
                lapsed: lapsed?.status,
                swept: swept.map((claim) => ({ row: claim.entry.key.contextId, attempts: claim.attempts }))
            }).toEqual({
                beforeLapse: false,
                aborted: true,
                // A renewal the store refuses is asked for; one past the ceiling is not.
                renewals: expiresAfterMs < AL_WORK_CLAIM_HOLD_CEILING_MS ? lapsedAtMs / HALF_LEASE_MS : lapsedAtMs / HALF_LEASE_MS - 1,
                lost: 1,
                lapsed: EntityStatus.RESERVED,
                swept: [{ row: 'a', attempts: 2 }]
            });
        }
    );

    // The row ends a lifetime plus one lease after its claim, as #1195's browser rows of an ordered copy do. Whatever the
    // phase of that end against the 5 s renewals, the claim's last lease ends between one lease and half a lease before
    // it, so another owner has at least half a lease of the row to recover it in (ruling 10).
    it.each([
        { lifetimeMs: 10_000 },
        { lifetimeMs: 10_001 },
        { lifetimeMs: 10_200 },
        { lifetimeMs: 12_500 },
        { lifetimeMs: 14_999 },
        { lifetimeMs: 15_000 },
        { lifetimeMs: 15_001 },
        { lifetimeMs: 17_500 }
    ])(
        'ends a claim\'s last lease between one lease and half a lease before a row that ends $lifetimeMs ms plus a lease after its claim',
        async ({ lifetimeMs }) => {
            const expiresAfterMs = lifetimeMs + LEASE_MS;
            const harness = await startRenewalHarness({ answers: { a: 'gated' }, expiresAfterMs: { a: expiresAfterMs } });
            const batch = harness.runBatch();
            await expect.poll(() => harness.log).toEqual(['run:a']);
            const signal = harness.workLoop.getClaimSignal(newWorkEntry('AL_TEST', 'a').key);

            while (!signal.aborted) {
                await harness.advance(HALF_LEASE_MS);
            }
            const lapsed = (await harness.readRow('a'))!;
            harness.open('a');
            await batch;
            const recoveryWindowMs = Number(lapsed.audit.expiryTs.epochMilliseconds) -
                (lapsed.dequeueAudit.startTs!.epochMilliseconds + LEASE_MS);

            expect({
                moreThanHalfALease: recoveryWindowMs > HALF_LEASE_MS,
                atMostALease: recoveryWindowMs <= LEASE_MS
            }).toEqual({ moreThanHalfALease: true, atMostALease: true });
        }
    );

    it('answers a held claim\'s lease end as last renewed, and 0 once it is lost or released', async () => {
        const harness = await startRenewalHarness({ answers: { a: 'gated', b: 'gated' } });
        const batch = harness.runBatch();
        await expect.poll(() => harness.log).toEqual(['run:a']);
        const readLeaseUntilMs = (effectId: string) => harness.workLoop.getClaimLeaseUntilMs(harness.claims.get(effectId)!);
        const claimedAtMs = (await harness.readRow('a'))!.dequeueAudit.startTs!.epochMilliseconds;
        const first = readLeaseUntilMs('a');

        await harness.advance(HALF_LEASE_MS);
        const renewed = readLeaseUntilMs('a');
        await harness.completeElsewhere('b');
        await harness.advance(HALF_LEASE_MS);
        const afterLoss = readLeaseUntilMs('b');
        harness.open('a');
        harness.open('b');
        await batch;

        expect({ first, renewed, afterLoss, afterRelease: readLeaseUntilMs('a') }).toEqual({
            first: claimedAtMs + LEASE_MS,
            renewed: claimedAtMs + HALF_LEASE_MS + LEASE_MS,
            afterLoss: 0,
            afterRelease: 0
        });
    });

    it('answers a lease end of 0 for a claim that lapsed at its hold ceiling', async () => {
        const harness = await startRenewalHarness({ answers: { a: 'gated' } });
        void harness.runBatch();
        await expect.poll(() => harness.log).toEqual(['run:a']);
        const claim = harness.claims.get('a')!;

        await harness.advance(AL_WORK_CLAIM_HOLD_CEILING_MS - HALF_LEASE_MS - 1);
        const beforeLapse = harness.workLoop.getClaimLeaseUntilMs(claim);
        await harness.advance(1);

        expect({ heldBeforeLapse: beforeLapse > 0, afterLapse: harness.workLoop.getClaimLeaseUntilMs(claim) })
            .toEqual({ heldBeforeLapse: true, afterLapse: 0 });
    });

    it('answers a held claim\'s renewed lease end, and its first lease end once it lapsed', async () => {
        const harness = await startRenewalHarness({ answers: { a: 'gated' } });
        void harness.runBatch();
        await expect.poll(() => harness.log).toEqual(['run:a']);
        const claim = harness.claims.get('a')!;
        const claimedAtMs = (await harness.readRow('a'))!.dequeueAudit.startTs!.epochMilliseconds;

        await harness.advance(HALF_LEASE_MS);
        const renewed = harness.workLoop.getClaimRenewedLeaseUntilMs(claim);
        await harness.advance(AL_WORK_CLAIM_HOLD_CEILING_MS - 2 * HALF_LEASE_MS);

        expect({ renewed, afterLapse: harness.workLoop.getClaimRenewedLeaseUntilMs(claim) }).toEqual({
            renewed: claimedAtMs + HALF_LEASE_MS + LEASE_MS,
            afterLapse: claim.leaseUntilMs
        });
    });

    it('answers an aborted signal for a row it holds no claim on', () => {
        const harness = startIdleLoop();

        expect(harness.getClaimSignal(newWorkEntry('AL_TEST', 'unclaimed').key).aborted).toBe(true);
    });
});

describe('the live claims of a work loop', () => {
    it('answers the lease end of the claim that holds a row, and none for an older claim of that row', () => {
        const leases = startClaimLeases({ answers: [] });
        const older = toTestClaim('a', 10_000);
        const newer = toTestClaim('a', 25_000);
        leases.hold([older]);
        const olderWhileHeld = leases.claims.getLeaseUntilMs(older);
        leases.hold([newer]);

        expect({ olderWhileHeld, older: leases.claims.getLeaseUntilMs(older), newer: leases.claims.getLeaseUntilMs(newer) })
            .toEqual({ olderWhileHeld: 10_000, older: 0, newer: 25_000 });
    });

    it('reports a renewal the store did not answer once, tries it again a tenth of the lease later, and loses nothing', async () => {
        const leases = startClaimLeases({ answers: ['reject', 'renew', 'renew'] });
        leases.hold([toTestClaim('a', LEASE_MS)]);

        await leases.timers.advance(HALF_LEASE_MS);
        const atFailure = { renewals: leases.renewals.length, failures: leases.failures.length };
        await leases.timers.advance(LEASE_MS / 10 - 1);
        const beforeRetry = leases.renewals.length;
        await leases.timers.advance(1);
        const atRetry = leases.renewals.map((renewal) => renewal.atMs);
        await leases.timers.advance(HALF_LEASE_MS);

        expect({ atFailure, beforeRetry, atRetry, renewedAtMs: leases.renewals.map((renewal) => renewal.atMs) }).toEqual({
            atFailure: { renewals: 1, failures: 1 },
            beforeRetry: 1,
            atRetry: [HALF_LEASE_MS, HALF_LEASE_MS + LEASE_MS / 10],
            renewedAtMs: [HALF_LEASE_MS, HALF_LEASE_MS + LEASE_MS / 10, LEASE_MS + LEASE_MS / 10]
        });
        expect({ lost: leases.claims.takeLostCount(), signalAborted: leases.claims.getSignal(toTestClaim('a', 0).entry.key).aborted })
            .toEqual({ lost: 0, signalAborted: false });
    });

    it.each([-6_000, 6_000])(
        'renews at half the lease after each answer on its own clock, with the store\'s clock %i ms off',
        async (storeClockOffsetMs) => {
            const leases = startClaimLeases({ answers: ['renew', 'renew', 'renew'], storeClockOffsetMs });
            // The store stamped the reservation on its own clock, as it stamps each renewal.
            leases.hold([toTestClaim('a', storeClockOffsetMs + LEASE_MS)]);

            await leases.timers.advance(HALF_LEASE_MS - 1);
            const beforeHalf = leases.renewals.length;
            await leases.timers.advance(1 + HALF_LEASE_MS);

            expect({ beforeHalf, renewedAtMs: leases.renewals.map((renewal) => renewal.atMs) })
                .toEqual({ beforeHalf: 0, renewedAtMs: [HALF_LEASE_MS, LEASE_MS] });
        }
    );

    it('renews half a lease after it asked for the last renewal, however late the store answered', async () => {
        const answerDelayMs = 2_000;
        const leases = startClaimLeases({ answers: ['renew', 'renew', 'renew'], answerDelayMs });
        leases.hold([toTestClaim('a', LEASE_MS)]);

        // The timers move, and the loop's clock is `answerDelayMs` further on once each answer reaches it.
        await leases.timers.advance(HALF_LEASE_MS);
        await leases.timers.advance(HALF_LEASE_MS - answerDelayMs - 1);
        const beforeSecond = leases.renewals.length;
        await leases.timers.advance(1);

        expect({ beforeSecond, renewedAtMs: leases.renewals.map((renewal) => renewal.atMs) })
            .toEqual({ beforeSecond: 1, renewedAtMs: [HALF_LEASE_MS, LEASE_MS] });
    });

    it('releases a renewed claim with the row and the lease end the store last answered', async () => {
        const leases = startClaimLeases({ answers: ['renew'] });
        const claim = toTestClaim('a', LEASE_MS);
        leases.hold([claim]);

        await leases.timers.advance(HALF_LEASE_MS);
        const { owed: [release] } = await leases.claims.takeReleases([{ claim, outcome: { status: 'completed' } }]);

        expect({ attempts: release.claim.attempts, leaseUntilMs: release.claim.leaseUntilMs, renewed: release.claim.entry !== claim.entry })
            .toEqual({ attempts: claim.attempts, leaseUntilMs: HALF_LEASE_MS + LEASE_MS, renewed: true });
    });

    it('still releases its claims when stating a failed renewal throws', async () => {
        const leases = startClaimLeases({
            answers: ['reject'],
            reportFailure: () => {
                throw new Error('The failure report threw');
            }
        });
        const claim = toTestClaim('a', LEASE_MS);
        leases.hold([claim]);
        const failures = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        onTestFinished(() => failures.mockRestore());

        await leases.timers.advance(HALF_LEASE_MS);
        const { owed } = await leases.claims.takeReleases([{ claim, outcome: { status: 'completed' } }]);

        expect(owed.map((release) => release.claim)).toEqual([claim]);
    });

    it('reports a release the store rejected at the renewal past the ceiling once, writes it again a tenth of the lease later, and loses nothing', async () => {
        const run = startClaimLeases({ answers: Array.from({ length: 10 }, () => 'renew'), rejectedReleases: 1 });
        const release = { claim: toTestClaim('a', LEASE_MS), outcome: { status: 'completed' } } as const;
        run.hold([release.claim]);
        run.claims.owe(release);

        await run.timers.advance(AL_WORK_CLAIM_HOLD_CEILING_MS - HALF_LEASE_MS);
        const heldAfterRejection = run.claims.isHeld(release.claim);
        await run.timers.advance(LEASE_MS / 10);
        const taken = await run.claims.takeReleases([release]);

        expect({
            releases: run.releases,
            failures: run.failures.map((failure) => failure.message),
            heldAfterRejection,
            taken: { owed: taken.owed.length, lost: taken.lost.length, released: taken.released.length },
            lost: run.claims.takeLostCount(),
            lapseReleased: [run.claims.takeLapseReleasedCount(), run.claims.takeLapseReleasedCount()]
        }).toEqual({
            releases: [{ atMs: 55_000, rows: 'a' }, { atMs: 56_000, rows: 'a' }],
            failures: ['The store did not answer the release'],
            heldAfterRejection: true,
            taken: { owed: 0, lost: 0, released: 1 },
            lost: 0,
            lapseReleased: [1, 0]
        });
    });

    it('keeps the release a newer claim of the row owes when an older claim of it is disowned', async () => {
        const run = startClaimLeases({ answers: Array.from({ length: 10 }, () => 'renew') });
        const older = toTestClaim('a', LEASE_MS);
        const release = { claim: toTestClaim('a', LEASE_MS), outcome: { status: 'completed' } } as const;
        run.hold([older]);
        run.hold([release.claim]);
        run.claims.owe(release);

        const disowned = run.claims.disown(older);
        await run.timers.advance(AL_WORK_CLAIM_HOLD_CEILING_MS - HALF_LEASE_MS);

        expect({ disowned, releases: run.releases }).toEqual({ disowned: false, releases: [{ atMs: 55_000, rows: 'a' }] });
    });

    it('takes no release back while a renewal of its claim is unanswered, though no claim still held is due', async () => {
        const renewalAnswer = Promise.withResolvers<void>();
        const run = startClaimLeases({ answers: ['renew'], renewalAnswer: renewalAnswer.promise });
        const older = toTestClaim('z', LEASE_MS);
        const claim = toTestClaim('a', LEASE_MS + 1_000);
        run.hold([older]);
        await run.timers.advance(1_000);
        run.hold([claim]);
        run.claims.owe({ claim, outcome: { status: 'retry' } });
        const renewing = run.timers.advanceTo(HALF_LEASE_MS);
        await expect.poll(() => run.renewals).toEqual([{ atMs: HALF_LEASE_MS, rows: 'z,a' }]);
        run.claims.drop(older);

        const whileRenewing = run.claims.disown(claim);
        renewalAnswer.resolve();
        await renewing;

        expect({ whileRenewing, answered: run.claims.disown(claim) }).toEqual({ whileRenewing: false, answered: true });
    });

    it.each([
        { reserved: 'as pending work', recovered: false, taken: { owed: 0, lost: 0, released: 1 }, lost: 0, aborted: false },
        { reserved: 'from a lease that ran out', recovered: true, taken: { owed: 0, lost: 1, released: 0 }, lost: 1, aborted: true }
    ])(
        'answers a claim whose row is reserved again $reserved while its release at the ceiling is in flight: lost $lost',
        async ({ recovered, taken: expectedTaken, lost, aborted }) => {
            const releaseAnswer = Promise.withResolvers<void>();
            const run = startClaimLeases({ answers: Array.from({ length: 10 }, () => 'renew'), releaseAnswer: releaseAnswer.promise });
            const release = { claim: toTestClaim('a', LEASE_MS), outcome: { status: 'retry' } } as const;
            const newer = { ...toTestClaim('a', AL_WORK_CLAIM_HOLD_CEILING_MS + HALF_LEASE_MS), recovered };
            run.hold([release.claim]);
            run.claims.owe(release);
            const signal = run.claims.getSignal(release.claim.entry.key);

            const advancing = run.timers.advance(AL_WORK_CLAIM_HOLD_CEILING_MS - HALF_LEASE_MS);
            await vi.waitFor(() => expect(run.releases).toHaveLength(1), { interval: 1 });
            run.hold([newer]);
            releaseAnswer.resolve();
            await advancing;
            const taken = await run.claims.takeReleases([release]);

            expect({
                taken: { owed: taken.owed.length, lost: taken.lost.length, released: taken.released.length },
                lost: run.claims.takeLostCount(),
                lapseReleased: run.claims.takeLapseReleasedCount(),
                aborted: signal.aborted,
                newerHeld: run.claims.isHeld(newer)
            }).toEqual({ taken: expectedTaken, lost, lapseReleased: expectedTaken.released, aborted, newerHeld: true });
        }
    );

    it('counts a claim as lost when its row is reserved again after the store rejected its release at the ceiling', async () => {
        const run = startClaimLeases({ answers: Array.from({ length: 10 }, () => 'renew'), rejectedReleases: 1 });
        const release = { claim: toTestClaim('a', LEASE_MS), outcome: { status: 'retry' } } as const;
        run.hold([release.claim]);
        run.claims.owe(release);

        await run.timers.advance(AL_WORK_CLAIM_HOLD_CEILING_MS - HALF_LEASE_MS);
        run.hold([toTestClaim('a', AL_WORK_CLAIM_HOLD_CEILING_MS + HALF_LEASE_MS)]);
        const taken = await run.claims.takeReleases([release]);

        expect({ releases: run.releases.length, lost: taken.lost.length, released: taken.released.length })
            .toEqual({ releases: 1, lost: 1, released: 0 });
    });

    it('writes no release when every finished claim a renewal left out reads back as no longer held', async () => {
        const run = startClaimLeases({ answers: [] });
        const release = { claim: toTestClaim('a', LEASE_MS), outcome: { status: 'completed' } } as const;
        run.hold([release.claim]);
        run.claims.owe(release);

        await run.timers.advance(HALF_LEASE_MS);

        expect({ renewals: run.renewals.length, releases: run.releases, lost: run.claims.takeLostCount() })
            .toEqual({ renewals: 1, releases: [], lost: 1 });
    });

    it('renews a claim while its lease ends within the hold ceiling, and lets it lapse at the renewal past it', async () => {
        const leases = startClaimLeases({ answers: Array<ClaimLeasesAnswer>(2 * AL_WORK_CLAIM_HOLD_CEILING_MS / LEASE_MS).fill('renew') });
        const claim = toTestClaim('a', LEASE_MS);
        leases.hold([claim]);
        const signal = leases.claims.getSignal(claim.entry.key);

        await leases.timers.advance(AL_WORK_CLAIM_HOLD_CEILING_MS - LEASE_MS);
        const atCeiling = { aborted: signal.aborted, lost: leases.claims.takeLostCount() };
        await leases.timers.advance(HALF_LEASE_MS);
        const { owed, lost } = await leases.claims.takeReleases([{ claim, outcome: { status: 'completed' } }]);

        expect({
            atCeiling,
            renewedAtMs: leases.renewals.map((renewal) => renewal.atMs),
            aborted: signal.aborted,
            lost: leases.claims.takeLostCount(),
            releases: { owed: owed.length, lost: lost.length },
            pendingTimers: leases.timers.pendingCount()
        }).toEqual({
            atCeiling: { aborted: false, lost: 0 },
            renewedAtMs: Array.from(
                { length: (AL_WORK_CLAIM_HOLD_CEILING_MS - LEASE_MS) / HALF_LEASE_MS },
                (_, index) => (index + 1) * HALF_LEASE_MS
            ),
            aborted: true,
            lost: 1,
            releases: { owed: 0, lost: 1 },
            pendingTimers: 0
        });
    });

    it('answers a held claim\'s row as the store last renewed it, and none once it is released', async () => {
        const leases = startClaimLeases({ answers: ['renew', 'renew'] });
        const claim = toTestClaim('a', LEASE_MS);
        leases.hold([claim]);
        const claimed = await leases.claims.readEntry(claim);

        await leases.timers.advance(HALF_LEASE_MS);
        const renewedOnce = await leases.claims.readEntry(claim);
        await leases.timers.advance(HALF_LEASE_MS);
        const renewedTwice = await leases.claims.readEntry(claim);
        await leases.claims.takeReleases([{ claim, outcome: { status: 'completed' } }]);

        expect({
            claimed: claimed === claim.entry,
            renewedOnce: renewedOnce !== undefined && renewedOnce !== claim.entry,
            renewedTwice: renewedTwice !== undefined && renewedTwice !== renewedOnce,
            released: await leases.claims.readEntry(claim)
        }).toEqual({ claimed: true, renewedOnce: true, renewedTwice: true, released: undefined });
    });

    it('answers a claim a renewal found lost with no row', async () => {
        const leases = startClaimLeases({ answers: [] });
        const claim = toTestClaim('a', LEASE_MS);
        leases.hold([claim]);

        await leases.timers.advance(HALF_LEASE_MS);

        expect(await leases.claims.readEntry(claim)).toBeUndefined();
    });

    it('answers an older claim of a row a newer claim replaced with no row, never the newer claim\'s row', async () => {
        const leases = startClaimLeases({ answers: [] });
        const older = toTestClaim('a', LEASE_MS);
        const newer = toTestClaim('a', LEASE_MS);
        leases.hold([older]);

        leases.hold([newer]);

        expect({ older: await leases.claims.readEntry(older), newer: await leases.claims.readEntry(newer) })
            .toEqual({ older: undefined, newer: newer.entry });
    });

    it('lets a newer claim of a row replace an older one: the older is lost once, aborts, and owes no release', async () => {
        const leases = startClaimLeases({ answers: [] });
        const older = toTestClaim('a', LEASE_MS);
        const newer = toTestClaim('a', LEASE_MS);
        leases.hold([older]);
        const olderSignal = leases.claims.getSignal(older.entry.key);

        leases.hold([newer]);
        const lost = [leases.claims.takeLostCount(), leases.claims.takeLostCount()];
        const { owed: fromOlder } = await leases.claims.takeReleases([{ claim: older, outcome: { status: 'completed' } }]);
        const { owed: fromNewer } = await leases.claims.takeReleases([{ claim: newer, outcome: { status: 'completed' } }]);

        expect({
            lost,
            olderAborted: olderSignal.aborted,
            fromOlder: fromOlder.length,
            fromNewer: fromNewer.map((release) => release.claim)
        }).toEqual({ lost: [1, 0], olderAborted: true, fromOlder: 0, fromNewer: [newer] });
    });
});

/** How each renewal answers, in order: every lease renewed, or a rejection. */
type ClaimLeasesAnswer = 'renew' | 'reject';

interface ClaimLeasesRun {
    readonly claims: ALWorkClaimLeases;
    readonly timers: ReturnType<typeof createManualTimers>;
    /** Each renewal the leases asked for, when and of which rows. */
    readonly renewals: { readonly atMs: number; readonly rows: string; }[];
    /** Each release the leases wrote themselves, when and of which rows, the rejected ones among them. */
    readonly releases: { readonly atMs: number; readonly rows: string; }[];
    readonly failures: Error[];
    hold(claims: readonly ALWorkClaim[]): void;
}

/** One loop's live claims over a store that stamps the lease on the loop's clock shifted by `storeClockOffsetMs`. */
interface ClaimLeasesInput {
    readonly answers: readonly ClaimLeasesAnswer[];
    readonly storeClockOffsetMs?: number;
    /**
     * How long after the store renewed its answer reaches the loop, on the loop's clock, which moves that far with no
     * timer running on the way; by default at once.
     */
    readonly answerDelayMs?: number;
    /** Each renewal answers once the store renewed and this settled; by default at once. */
    readonly renewalAnswer?: Promise<void>;
    /** States a failed renewal; by default it collects it in `failures`. */
    readonly reportFailure?: (error: Error) => void;
    /** How many of the releases the leases write themselves the store rejects, the first ones; by default none. */
    readonly rejectedReleases?: number;
    /** Each release the leases write themselves answers once the store wrote it and this settled; by default at once. */
    readonly releaseAnswer?: Promise<void>;
}

function startClaimLeases(input: ClaimLeasesInput): ClaimLeasesRun {
    const timers = createManualTimers(0);
    const renewals: { atMs: number; rows: string; }[] = [];
    const releases: { atMs: number; rows: string; }[] = [];
    const failures: Error[] = [];
    const answers = [...input.answers];
    let answerDelaysMs = 0;
    const clock = { nowMs: () => timers.nowMs() + answerDelaysMs };
    const claims = new ALWorkClaimLeases({
        port: {
            leaseMs: LEASE_MS,
            renewAll: async (leases) => {
                renewals.push({ atMs: clock.nowMs(), rows: leases.map((lease) => lease.entry.key.contextId).join(',') });
                const answer = answers.shift();
                if (answer === 'reject') {
                    throw new Error('The store did not answer the renewal');
                }
                const storeNowMs = clock.nowMs() + (input.storeClockOffsetMs ?? 0);
                answerDelaysMs += input.answerDelayMs ?? 0;
                await input.renewalAnswer;
                // Past its scripted answers, the store answers nothing: every lease is lost and renewal stops.
                return answer === undefined ? new Map() : toRenewedLeases(leases, storeNowMs);
            },
            releaseAll: async (written) => {
                releases.push({ atMs: clock.nowMs(), rows: written.map((release) => release.claim.entry.key.contextId).join(',') });
                if (releases.length <= (input.rejectedReleases ?? 0)) {
                    throw new Error('The store did not answer the release');
                }
                await input.releaseAnswer;
            },
            // The store holds no row: a finished claim a renewal leaves out reads as taken over.
            readEntry: async () => undefined
        },
        clock,
        timers,
        reportFailure: input.reportFailure ?? ((error) => failures.push(error))
    });
    return { claims, timers, renewals, releases, failures, hold: (held) => claims.hold(held) };
}

function toRenewedLeases(leases: readonly ALWorkLease[], storeNowMs: number): ReadonlyMap<string, ALWorkLease> {
    return new Map(leases.map((lease) => [toKeyAsString(lease.entry.key), { ...lease, entry: { ...lease.entry }, leaseUntilMs: storeNowMs + LEASE_MS }]));
}

/** A claim of the row `effectId` whose lease the store stamped to end at `leaseUntilMs`. */
function toTestClaim(effectId: string, leaseUntilMs: number): ALWorkClaim {
    return { entry: newWorkEntry('AL_TEST', effectId), attempts: 1, leaseUntilMs, recovered: false };
}

async function startRenewalHarness(input: RenewalHarnessInput): Promise<RenewalHarness> {
    // A row stamps its own due time from the wall clock as it is built, so the work clock starts past it.
    const timers = createManualTimers(Date.now() + 1_000);
    let skippedMs = 0;
    const nowMs = () => timers.nowMs() + skippedMs;
    const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(nowMs()));
    const log: string[] = [];
    const claims = new Map<string, ALWorkClaim>();
    const batches: ALWorkBatchDiagnostics[] = [];
    const batchEnds: ((event: ALWorkBatchDiagnostics) => void)[] = [];
    const gates = new Map(Object.keys(input.answers).map((effectId) => [effectId, Promise.withResolvers<void>()]));
    const renewalAnswer = Promise.withResolvers<void>();
    let failSelection = false;
    let selectionFailures = 0;
    if (input.holdRenewalAnswer !== true) {
        renewalAnswer.resolve();
    }
    const port = createLoggingPort(
        createALWorkQueuePort({
            queue,
            workTypes: AL_TEST_TYPES,
            leaseMs: LEASE_MS,
            nowMs,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        }),
        log,
        {
            finalized: input.finalized === undefined ? undefined : newWorkEntry('AL_TEST', input.finalized),
            renewalAnswer: renewalAnswer.promise
        }
    );
    const workLoop = new ALWorkLoop({
        timers,
        workerId: 'renewal-worker',
        port,
        queueEngine: createEngine(),
        ownsQueueEngine: false,
        clock: { nowMs },
        pageSize: 16,
        readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
        readNextReadyAtMs: () => readTestALWorkReadyAtMs(queue, AL_TEST_TYPES, nowMs()),
        selectReady: async (claimable, size) => {
            if (failSelection) {
                failSelection = false;
                selectionFailures += 1;
                throw new Error('The selection threw');
            }
            const reserved = await claimable.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() });
            reserved.forEach((claim) => claims.set(claim.entry.key.contextId, claim));
            return toTestALWorkReadySelection(reserved);
        },
        claimSuccessor: undefined,
        runClaimGroup: input.throwingGroup === true
            ? () => {
                throw new Error('The claim group threw');
            }
            : undefined,
        runClaim: async (claim) => {
            const effectId = claim.entry.key.contextId;
            log.push(`run:${effectId}`);
            skippedMs += input.skipWhileRunning?.[effectId] ?? 0;
            const gate = gates.get(effectId)!.promise;
            switch (input.answers[effectId]) {
                case 'completed':
                    return { status: 'completed' };
                case 'gated':
                    await gate;
                    return { status: 'completed' };
                case 'retained':
                    return { status: 'retained', settled: gate.then(() => ({ status: 'completed' })) };
            }
        },
        diagnostics: (event) => {
            if (event.kind === 'work-batch') {
                batches.push(event);
                batchEnds.splice(0).forEach((resolve) => resolve(event));
            }
        }
    });
    onTestFinished(async () => {
        gates.forEach((gate) => gate.resolve());
        renewalAnswer.resolve();
        await workLoop.dispose();
    });
    for (const effectId of [...Object.keys(input.answers), ...(input.finalized === undefined ? [] : [input.finalized])]) {
        const entry = newWorkEntry('AL_TEST', effectId);
        const expiresAfterMs = input.expiresAfterMs?.[effectId];
        await queue.enqueueIfAbsent(
            expiresAfterMs === undefined
                ? entry
                : { ...entry, audit: { ...entry.audit, expiryTs: Temporal.Instant.fromEpochMilliseconds(nowMs() + expiresAfterMs) } }
        );
    }
    const readRow = (effectId: string) => queue.getItem(newWorkEntry('AL_TEST', effectId).key);
    return {
        queue,
        workLoop,
        log,
        claims,
        batches,
        open: (effectId) => gates.get(effectId)!.resolve(),
        advance: (ms) => timers.advance(ms),
        runBatch: () => {
            const ended = new Promise<ALWorkBatchDiagnostics>((resolve) => batchEnds.push(resolve));
            workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
            return ended;
        },
        readRow,
        completeElsewhere: async (effectId) => {
            const row = await readRow(effectId);
            await queue.releaseEntries([{ entry: row!, disposition: { status: EntityStatus.COMPLETED, delayMs: null } }]);
        },
        answerRenewal: () => renewalAnswer.resolve(),
        pendingTimerCount: () => timers.pendingCount(),
        failNextSelection: () => {
            failSelection = true;
        },
        selectionFailures: () => selectionFailures
    };
}

interface LoggingPortInput {
    /** The row the exhaustion sweep reserves once, as a sweep reserves an exhausted row. */
    readonly finalized: ResourceEntry | undefined;
    /** Each renewal answers once the store renewed and this settled. */
    readonly renewalAnswer: Promise<void>;
}

/** The port the loop writes through, logging each renewal and each release that names rows. */
function createLoggingPort(port: ALWorkQueuePort, log: string[], input: LoggingPortInput): ALWorkQueuePort {
    const { finalized } = input;
    let sweepLeft = finalized !== undefined;
    const toRows = (entries: readonly { readonly entry: ResourceEntry; }[]) => entries.map(({ entry }) => entry.key.contextId).join(',');
    return {
        ...port,
        finalizeExhausted: async () => {
            if (!sweepLeft || finalized === undefined) {
                return [];
            }
            sweepLeft = false;
            return await port.claimObserved([(await port.readEntry(finalized.key))!]);
        },
        renewAll: async (leases) => {
            log.push(`renew:${toRows(leases)}`);
            const renewed = await port.renewAll(leases);
            await input.renewalAnswer;
            return renewed;
        },
        releaseAll: async (releases) => {
            if (releases.length > 0) {
                log.push(`release:${toRows(releases.map((release) => release.claim))}`);
            }
            await port.releaseAll(releases);
        }
    };
}

function startIdleLoop(): ALWorkLoop {
    const queue = new InMemoryQueueBox();
    const workLoop = new ALWorkLoop({
        timers: createManualTimers(0),
        workerId: 'idle-worker',
        port: createALWorkQueuePort({
            queue,
            workTypes: AL_TEST_TYPES,
            leaseMs: LEASE_MS,
            nowMs: Date.now,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        }),
        queueEngine: createEngine(),
        ownsQueueEngine: false,
        clock: { nowMs: Date.now },
        pageSize: 16,
        readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
        readNextReadyAtMs: async () => undefined,
        selectReady: async () => toTestALWorkReadySelection([]),
        claimSuccessor: undefined,
        runClaim: async () => ({ status: 'completed' }),
        diagnostics: undefined
    });
    onTestFinished(() => workLoop.dispose());
    return workLoop;
}
