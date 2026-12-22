import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished } from 'vitest';

import { AL_OUTBOUND_WORK_LEASE_MS } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { AL_WORK_READINESS_MEMORY_MS, ALWorkLoop, type ALWorkBatchDiagnostics } from '@shared/alm/work/al-work-loop.ts';
import { createALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';
import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';

import { createManualTimers } from '../../resilience/manual-timers.ts';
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
