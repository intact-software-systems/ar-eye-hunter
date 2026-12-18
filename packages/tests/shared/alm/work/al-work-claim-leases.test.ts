import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished } from 'vitest';

import { AL_WORK_READINESS_MEMORY_MS, ALWorkLoop, type ALWorkBatchDiagnostics } from '@shared/alm/work/al-work-loop.ts';
import { createALWorkQueuePort, type ALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';
import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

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
}

interface RenewalHarness {
    readonly queue: InMemoryQueueBox;
    readonly workLoop: ALWorkLoop;
    /** `run:<row>`, `renew:<rows>` and `release:<rows>`, in the order they happened. */
    readonly log: string[];
    readonly batches: ALWorkBatchDiagnostics[];
    open(effectId: string): void;
    /** Moves the work clock and the timers, running every timer that falls due on the way. */
    advance(ms: number): Promise<void>;
    /** Runs one batch and resolves at its end. */
    runBatch(): Promise<ALWorkBatchDiagnostics>;
    readRow(effectId: string): Promise<ResourceEntry | undefined>;
    /** Completes the reserved row as another work owner would. */
    completeElsewhere(effectId: string): Promise<void>;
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

    it('answers an aborted signal for a row it holds no claim on', () => {
        const harness = startIdleLoop();

        expect(harness.getClaimSignal(newWorkEntry('AL_TEST', 'unclaimed').key).aborted).toBe(true);
    });
});

async function startRenewalHarness(input: RenewalHarnessInput): Promise<RenewalHarness> {
    // A row stamps its own due time from the wall clock as it is built, so the work clock starts past it.
    const timers = createManualTimers(Date.now() + 1_000);
    let skippedMs = 0;
    const nowMs = () => timers.nowMs() + skippedMs;
    const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(nowMs()));
    const log: string[] = [];
    const batches: ALWorkBatchDiagnostics[] = [];
    const batchEnds: ((event: ALWorkBatchDiagnostics) => void)[] = [];
    const gates = new Map(Object.keys(input.answers).map((effectId) => [effectId, Promise.withResolvers<void>()]));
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
        input.finalized === undefined ? undefined : newWorkEntry('AL_TEST', input.finalized)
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
        selectReady: async (claimable, size) =>
            toTestALWorkReadySelection(await claimable.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() })),
        claimSuccessor: undefined,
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
        await workLoop.dispose();
    });
    for (const effectId of [...Object.keys(input.answers), ...(input.finalized === undefined ? [] : [input.finalized])]) {
        await queue.enqueueIfAbsent(newWorkEntry('AL_TEST', effectId));
    }
    const readRow = (effectId: string) => queue.getItem(newWorkEntry('AL_TEST', effectId).key);
    return {
        queue,
        workLoop,
        log,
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
        }
    };
}

/**
 * The port the loop writes through, logging each renewal and each release that names rows. Its exhaustion sweep
 * reserves `finalized` once, as a sweep reserves an exhausted row.
 */
function createLoggingPort(port: ALWorkQueuePort, log: string[], finalized: ResourceEntry | undefined): ALWorkQueuePort {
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
            return await port.renewAll(leases);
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
