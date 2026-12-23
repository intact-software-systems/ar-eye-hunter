import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { AL_OUTBOUND_WORK_LEASE_MS } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { AL_WORK_READINESS_MEMORY_MS, ALWorkLoop, type ALWorkBatchDiagnostics } from '@shared/alm/work/al-work-loop.ts';
import { createALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';
import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';

import { createManualTimers } from '../../resilience/manual-timers.ts';
import {
    NOT_READY_BATCH_DEFAULTS,
    runNotReadyBatch,
    toNotReadyBatchRows,
    type NotReadyBatch
} from './al-work-not-ready-batch-harness.ts';
import { createEngine, newWorkEntry, readTestALWorkReadyAtMs, toTestALWorkReadySelection } from './al-work-test-entries.ts';

const AL_TEST_TYPES: ReadonlySet<string> = new Set(['AL_TEST']);
/** What a submission whose carrier is not ready asks for: `AL_SUBMISSION_NOT_READY_RETRY_MS`. */
const NOT_READY_RETRY_MS = 50;
const SLOW_CLAIM_MS = 100;
const NOT_READY_ROW = 'w-00-not-ready';

interface NotReadyRetryRun {
    /** When the row's first run asked to be run again. */
    readonly readyAtMs: number;
    /** The loop's clock at the start of the row's second run. */
    readonly secondRunAtMs: number;
}

/**
 * One work loop over the real port and the in-memory queue, on a clock the case moves. The first claim of its batch
 * answers `not-ready` for 50 ms later; each claim behind it takes 100 ms. Batches run as an engine round would start
 * them, back to back, until the row has run twice.
 */
async function runNotReadyRowBehind(slowClaimCount: number): Promise<NotReadyRetryRun> {
    // A row stamps its own due time from the wall clock as it is built, so the lane clock starts past it.
    const timers = createManualTimers(Date.now() + 1_000);
    const nowMs = () => timers.nowMs();
    const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(nowMs()));
    const port = createALWorkQueuePort({
        queue,
        workTypes: AL_TEST_TYPES,
        leaseMs: AL_OUTBOUND_WORK_LEASE_MS,
        nowMs,
        random: () => 0.5,
        leaseRecovery: { kind: 'every-batch' }
    });
    const notReadyRunsAtMs: number[] = [];
    const batchEnds: ((event: ALWorkBatchDiagnostics) => void)[] = [];
    let readyAtMs = Number.NaN;
    const workLoop = new ALWorkLoop({
        timers,
        workerId: 'not-ready-due-retry',
        port,
        queueEngine: createEngine(),
        ownsQueueEngine: false,
        clock: { nowMs },
        pageSize: 16,
        readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
        readNextReadyAtMs: () => readTestALWorkReadyAtMs(queue, AL_TEST_TYPES, nowMs()),
        selectReady: async (claimable, size) =>
            toTestALWorkReadySelection(
                await claimable.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() })
            ),
        claimSuccessor: undefined,
        runClaim: async (claim) => {
            if (claim.entry.key.contextId !== NOT_READY_ROW) {
                await timers.advance(SLOW_CLAIM_MS);
                return { status: 'completed' };
            }
            notReadyRunsAtMs.push(nowMs());
            if (notReadyRunsAtMs.length > 1) {
                return { status: 'completed' };
            }
            readyAtMs = nowMs() + NOT_READY_RETRY_MS;
            return { status: 'not-ready', readyAtMs };
        },
        diagnostics: (event) => {
            if (event.kind === 'work-batch') {
                batchEnds.splice(0).forEach((resolve) => resolve(event));
            }
        }
    });
    onTestFinished(() => workLoop.dispose());
    await queue.enqueueIfAbsent(newWorkEntry('AL_TEST', NOT_READY_ROW));
    for (let index = 1; index <= slowClaimCount; index += 1) {
        await queue.enqueueIfAbsent(newWorkEntry('AL_TEST', `w-${String(index).padStart(2, '0')}`));
    }
    for (let batch = 0; batch < 4 && notReadyRunsAtMs.length < 2; batch += 1) {
        const ended = new Promise<ALWorkBatchDiagnostics>((resolve) => batchEnds.push(resolve));
        workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
        await ended;
        // The engine starts the next batch no earlier than the row's due time.
        await timers.advanceTo(Math.max(nowMs(), readyAtMs));
    }
    return { readyAtMs, secondRunAtMs: notReadyRunsAtMs[1] };
}

describe('a row its claim answered not-ready for 50 ms later', () => {
    it('runs again when it falls due, alone in its batch', async () => {
        const run = await runNotReadyRowBehind(0);

        expect(run.secondRunAtMs - run.readyAtMs).toBe(0);
    });

    it('runs again no later than the claim in flight when it fell due, behind 13 claims of 100 ms each', async () => {
        const run = await runNotReadyRowBehind(13);

        // On the batch-end release it is 1,250 ms: the row stays reserved until all 13 claims behind it have run.
        expect(run.secondRunAtMs - run.readyAtMs).toBe(SLOW_CLAIM_MS - NOT_READY_RETRY_MS);
    });
});

const SHORT_LEASE_MS = 400;

function toReleasedRows(batch: NotReadyBatch): string[][] {
    return batch.flushes.map((flush) => flush.map((release) => `${release.claim.entry.key.contextId}:${release.outcome.status}`));
}

describe('a batch that runs a due not-ready row again', () => {
    it('runs one waiting row again between two claims, the earliest due, and none once its own claims ran', async () => {
        const rows = toNotReadyBatchRows('r', 5);
        const batch = await runNotReadyBatch({
            ...NOT_READY_BATCH_DEFAULTS,
            rows,
            runClaim: async (_claim, { timers }) => {
                await timers.advance(10);
                return { status: 'not-ready', readyAtMs: timers.nowMs() };
            }
        });

        expect(batch.runs).toEqual(['r-01', 'r-01', 'r-02', 'r-01', 'r-03', 'r-02', 'r-04', 'r-01', 'r-05']);
        expect(toReleasedRows(batch).map((flush) => flush.sort())).toEqual([rows.map((row) => `${row}:not-ready`)]);
        expect(batch.otherQueueCalls).toEqual([]);
        expect(batch.ended).toMatchObject({
            claimedCount: 5,
            completedCount: 0,
            rescheduledCount: 5,
            rejectedCount: 0,
            end: 'drained',
            runDurationMs: 90
        });
    });

    it('releases a row once, as completed, when its second run in the batch completes, and states that run as its second', async () => {
        const batch = await runNotReadyBatch({
            ...NOT_READY_BATCH_DEFAULTS,
            rows: [NOT_READY_ROW, 'w-01', 'w-02'],
            runClaim: async (claim, { runs, timers }) => {
                if (claim.entry.key.contextId !== NOT_READY_ROW) {
                    await timers.advance(SLOW_CLAIM_MS);
                    return { status: 'completed' };
                }
                return runs.filter((row) => row === NOT_READY_ROW).length === 1
                    ? { status: 'not-ready', readyAtMs: timers.nowMs() + NOT_READY_RETRY_MS }
                    : { status: 'completed' };
            }
        });

        expect(batch.claimRuns).toEqual([
            `${NOT_READY_ROW}:claimed:1`,
            'w-01:claimed:1',
            `${NOT_READY_ROW}:claimed:2`,
            'w-02:claimed:1'
        ]);
        expect(toReleasedRows(batch)).toEqual([['w-01:completed', `${NOT_READY_ROW}:completed`, 'w-02:completed']]);
        expect(batch.otherQueueCalls).toEqual([]);
        expect(batch.ended).toMatchObject({ claimedCount: 3, completedCount: 3, rescheduledCount: 0, end: 'drained' });
    });

    it('states the row\'s run in the next batch as its first, after it ran twice in this one', async () => {
        const batch = await runNotReadyBatch({
            ...NOT_READY_BATCH_DEFAULTS,
            rows: [NOT_READY_ROW, 'w-01', 'w-02'],
            runClaim: async (claim, { runs, timers }) => {
                if (claim.entry.key.contextId !== NOT_READY_ROW) {
                    await timers.advance(SLOW_CLAIM_MS);
                    return { status: 'completed' };
                }
                return runs.filter((row) => row === NOT_READY_ROW).length < 3
                    ? { status: 'not-ready', readyAtMs: timers.nowMs() + NOT_READY_RETRY_MS }
                    : { status: 'completed' };
            }
        });
        const firstBatch = [...batch.claimRuns];
        await batch.timers.advance(NOT_READY_RETRY_MS);
        batch.workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
        await vi.waitFor(() => expect(batch.claimRuns.length).toBeGreaterThan(firstBatch.length), { interval: 1 });

        expect(firstBatch).toContain(`${NOT_READY_ROW}:claimed:2`);
        expect(batch.claimRuns.slice(firstBatch.length)).toEqual([`${NOT_READY_ROW}:claimed:1`]);
    });

    it('runs a row again ahead of each successor a completion hands its place to, and counts it once', async () => {
        const chain = toNotReadyBatchRows('d', 15);
        const batch = await runNotReadyBatch({
            ...NOT_READY_BATCH_DEFAULTS,
            rows: ['a-not-ready', chain[0]],
            runClaim: async (claim, { queue, timers }) => {
                const row = claim.entry.key.contextId;
                await timers.advance(10);
                if (row === 'a-not-ready') {
                    return { status: 'not-ready', readyAtMs: timers.nowMs() };
                }
                const next = chain.at(chain.indexOf(row) + 1);
                if (next === undefined) {
                    return { status: 'completed' };
                }
                await queue.enqueueIfAbsent(newWorkEntry('AL_TEST', next));
                return { status: 'completed-with-succession', succession: next };
            }
        });

        // Its own run, then one more ahead of each of the 15 rows the batch runs behind it.
        expect(batch.runs.filter((row) => row === 'a-not-ready')).toHaveLength(16);
        expect(batch.runs.at(-1)).toBe('d-15');
        expect(batch.ended).toMatchObject({ claimedCount: 16, completedCount: 15, rescheduledCount: 1, end: 'drained' });
    });

    it('does not run a row again through its own run when its claim ran in a claim group', async () => {
        const batch = await runNotReadyBatch({
            ...NOT_READY_BATCH_DEFAULTS,
            rows: [NOT_READY_ROW, 'w-01', 'w-02'],
            groupedRows: [NOT_READY_ROW],
            runClaim: async (claim, { timers }) => {
                if (claim.entry.key.contextId === NOT_READY_ROW) {
                    return { status: 'not-ready', readyAtMs: timers.nowMs() };
                }
                await timers.advance(SLOW_CLAIM_MS);
                return { status: 'completed' };
            }
        });

        expect(batch.runs).toEqual([NOT_READY_ROW, 'w-01', 'w-02']);
        expect(toReleasedRows(batch)).toEqual([[`${NOT_READY_ROW}:not-ready`, 'w-01:completed', 'w-02:completed']]);
        expect(batch.ended).toMatchObject({ claimedCount: 3, completedCount: 2, rescheduledCount: 1, runDurationMs: 200 });
    });

    it('does not run a row again whose claim a renewal found lost before it fell due', async () => {
        const batch = await runNotReadyBatch({
            ...NOT_READY_BATCH_DEFAULTS,
            rows: [NOT_READY_ROW, 'w-01', 'w-02', 'w-03', 'w-04'],
            leaseMs: SHORT_LEASE_MS,
            lostRow: NOT_READY_ROW,
            runClaim: async (claim, { timers }) => {
                if (claim.entry.key.contextId !== NOT_READY_ROW) {
                    await timers.advance(SLOW_CLAIM_MS);
                    return { status: 'completed' };
                }
                // Due after the renewal half a lease in, which answers this row as lost.
                return { status: 'not-ready', readyAtMs: timers.nowMs() + SHORT_LEASE_MS / 2 + NOT_READY_RETRY_MS };
            }
        });

        expect(batch.runs).toEqual([NOT_READY_ROW, 'w-01', 'w-02', 'w-03', 'w-04']);
        // The renewal read the row back as ended and wrote nothing: the batch's release is the one write.
        expect(toReleasedRows(batch)).toEqual([['w-01:completed', 'w-02:completed', 'w-03:completed', 'w-04:completed']]);
        expect(batch.ended).toMatchObject({ claimedCount: 5, completedCount: 4, rescheduledCount: 0, lostClaimCount: 1 });
    });

    it('runs a held row again in the gap where a lost one fell due before it', async () => {
        const lostRow = 'a-lost';
        const batch = await runNotReadyBatch({
            ...NOT_READY_BATCH_DEFAULTS,
            rows: [lostRow, 'b-held', 'w-01', 'w-02', 'w-03', 'w-04'],
            leaseMs: SHORT_LEASE_MS,
            lostRow,
            runClaim: async (claim, { runs, timers }) => {
                const row = claim.entry.key.contextId;
                if (row.startsWith('w-')) {
                    await timers.advance(SLOW_CLAIM_MS);
                    return { status: 'completed' };
                }
                // Both fall due while `w-03` runs, behind the renewal half a lease in, which answers `a-lost` as lost.
                const retryMs = SHORT_LEASE_MS / 2 + (row === lostRow ? NOT_READY_RETRY_MS : NOT_READY_RETRY_MS + 10);
                return runs.filter((ran) => ran === row).length === 1
                    ? { status: 'not-ready', readyAtMs: timers.nowMs() + retryMs }
                    : { status: 'completed' };
            }
        });

        expect(batch.runs).toEqual([lostRow, 'b-held', 'w-01', 'w-02', 'w-03', 'b-held', 'w-04']);
        expect(batch.ended).toMatchObject({ claimedCount: 6, completedCount: 5, rescheduledCount: 0, lostClaimCount: 1 });
    });

    it('runs nothing again once the loop is disposed mid-batch, and releases the row for the time it asked', async () => {
        let readyAtMs = Number.NaN;
        let disposing: Promise<void> | undefined;
        const batch = await runNotReadyBatch({
            ...NOT_READY_BATCH_DEFAULTS,
            rows: [NOT_READY_ROW, 'w-01', 'w-02'],
            runClaim: async (claim, { timers, workLoop }) => {
                if (claim.entry.key.contextId === NOT_READY_ROW) {
                    readyAtMs = timers.nowMs() + NOT_READY_RETRY_MS;
                    return { status: 'not-ready', readyAtMs };
                }
                disposing = workLoop.dispose();
                await timers.advance(SLOW_CLAIM_MS);
                return { status: 'completed' };
            }
        });
        await disposing;

        expect(batch.runs).toEqual([NOT_READY_ROW, 'w-01']);
        expect(batch.flushes.map((flush) => flush.map((release) => [release.claim.entry.key.contextId, release.outcome])))
            .toEqual([[
                [NOT_READY_ROW, { status: 'not-ready', readyAtMs }],
                ['w-01', { status: 'completed' }],
                ['w-02', { status: 'not-ready', readyAtMs: batch.timers.nowMs() }]
            ]]);
        expect(batch.ended).toMatchObject({ claimedCount: 3, completedCount: 1, rescheduledCount: 2, end: 'aborted' });
    });
});

describe('a not-ready row beside a turn that waits between two claims', () => {
    it.each([
        {
            due: 'before the turn runs, ahead of it, and not again behind it',
            retryMs: NOT_READY_RETRY_MS,
            events: ['a-not-ready@0', 'w-01@0', 'a-not-ready@100', 'turn@100', 'w-02@1100']
        },
        {
            due: 'while the turn runs, behind it and ahead of the next claim',
            retryMs: 150,
            events: ['a-not-ready@0', 'w-01@0', 'turn@100', 'a-not-ready@1100', 'w-02@1100']
        }
    ])('runs again once in that gap when it falls due $due', async ({ retryMs, events: expected }) => {
        const events: string[] = [];
        let startMs = 0;
        let turn: Promise<void> | undefined;
        const batch = await runNotReadyBatch({
            ...NOT_READY_BATCH_DEFAULTS,
            rows: ['a-not-ready', 'w-01', 'w-02'],
            runClaim: async (claim, { timers, workLoop }) => {
                startMs ||= timers.nowMs();
                const row = claim.entry.key.contextId;
                events.push(`${row}@${timers.nowMs() - startMs}`);
                if (row === 'a-not-ready') {
                    return { status: 'not-ready', readyAtMs: timers.nowMs() + retryMs };
                }
                if (row === 'w-01') {
                    // A control admission arrives while this claim runs and takes one second of the batch.
                    turn = workLoop.runInTurn(async () => {
                        events.push(`turn@${timers.nowMs() - startMs}`);
                        await timers.advance(1_000);
                    });
                }
                await timers.advance(SLOW_CLAIM_MS);
                return { status: 'completed' };
            }
        });
        await turn;

        expect({ events, flushes: batch.flushes.length }).toEqual({ events: expected, flushes: 1 });
    });
});
