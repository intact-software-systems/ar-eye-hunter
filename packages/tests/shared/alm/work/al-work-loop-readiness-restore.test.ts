import type { ALWorkAttemptResult, ALWorkReadinessProbeDiagnostics } from '@shared/alm/work/al-work-loop.ts';
import { AL_WORK_PROBE_EVERY_ROUND, AL_WORK_READINESS_MEMORY_MS, ALWorkLoop } from '@shared/alm/work/al-work-loop.ts';
import { createALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';
import type { ALWorkClaim, ALWorkOutcome } from '@shared/alm/work/al-work-queue-port.ts';
import { AL_WORK_UNDESCRIBED_COMMIT, type ALWorkCommittedRows } from '@shared/alm/work/al-work-readiness-memory.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { toKeyAsString } from '@shared/queuebox/ResourceEntry.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createManualTimers } from '../../resilience/manual-timers.ts';
import {
    collectProbe,
    fakePort,
    newWorkEntry,
    readTestALWorkReadyAtMs,
    toFakeALWorkClaim,
    toFakeALWorkKey,
    toTestALWorkReadySelection
} from './al-work-test-entries.ts';

import { ALWorkBatchTestObserver } from './al-work-batch-test-observer.ts';

const AL_TEST_TYPES: ReadonlySet<string> = new Set(['AL_TEST']);
/** Half the lease `fakePort` answers: the loop renews its claims this long after it holds them. */
const HALF_FAKE_LEASE_MS = 5_000;

interface RestoreFixture {
    readonly workLoop: ALWorkLoop;
    readonly engine: InboxOutboxEngine;
    readonly clock: { atMs: number; };
    /** What the next storage probe answers. */
    readonly storage: { readyAtMs: number | undefined; };
    readonly pending: ALWorkClaim[];
    readonly exhausted: ALWorkClaim[];
    readonly released: string[];
    readonly probes: ALWorkReadinessProbeDiagnostics[];
    readonly batches: ALWorkBatchTestObserver;
    /** Every time this owner handed the engine, in order. */
    readonly wakeAtCalls: (number | undefined)[];
}

/** What a claim may reach while it runs: the engine it shares, its own owner's commit, and its own writes. */
interface RestoreFixtureClaimScope {
    readonly engine: InboxOutboxEngine;
    readonly commit: () => void;
    readonly claimCommitted: () => void;
    readonly retain: () => Promise<ALWorkOutcome>;
    /** Runs the renewal of the loop's claims, due half a lease on, which finds every one of them lost. */
    readonly loseClaims: () => Promise<void>;
}

interface RestoreFixtureInput {
    readonly pageSize: number;
    readonly readinessMemoryMs: number;
    /** What storage probes answer until a test changes it. */
    readonly probedReadyAtMs: number | undefined;
    readonly runClaim: (claim: ALWorkClaim, scope: RestoreFixtureClaimScope) => Promise<ALWorkAttemptResult>;
}

interface UncleanBatchCase {
    readonly name: string;
    readonly pageSize: number;
    /** Rows the exhaustion sweep finalizes in the commit's batch. */
    readonly exhaustedRows: readonly string[];
    readonly runClaim: RestoreFixtureInput['runClaim'];
}

const UNCLEAN_BATCHES: readonly UncleanBatchCase[] = [
    { name: 'a retried claim', pageSize: 16, exhaustedRows: [], runClaim: async () => ({ status: 'retry' }) },
    {
        name: 'a claim not ready yet',
        pageSize: 16,
        exhaustedRows: [],
        runClaim: async () => ({ status: 'not-ready', readyAtMs: 11_000 })
    },
    {
        name: 'a retained claim',
        pageSize: 16,
        exhaustedRows: [],
        runClaim: async (_claim, scope) => ({ status: 'retained', settled: scope.retain() })
    },
    { name: 'a rejected claim', pageSize: 16, exhaustedRows: [], runClaim: async () => ({ status: 'non-retryable' }) },
    {
        name: 'an exhausted row the sweep finalized',
        pageSize: 16,
        exhaustedRows: ['exhausted-row'],
        runClaim: async () => ({ status: 'completed' })
    },
    { name: 'a full page', pageSize: 1, exhaustedRows: [], runClaim: async () => ({ status: 'completed' }) },
    {
        name: 'an external wake',
        pageSize: 16,
        exhaustedRows: [],
        runClaim: async (_claim, scope) => {
            scope.engine.wakeAfterExternalWrite(AL_TEST_TYPES);
            return { status: 'completed' };
        }
    },
    {
        name: 'a claim that committed work rows',
        pageSize: 16,
        exhaustedRows: [],
        runClaim: async (_claim, scope) => {
            scope.claimCommitted();
            return { status: 'completed' };
        }
    },
    {
        name: 'a claim its renewal found lost after it completed',
        pageSize: 16,
        exhaustedRows: [],
        runClaim: async (_claim, scope) => {
            await scope.loseClaims();
            return { status: 'completed' };
        }
    },
    {
        name: 'a commit behind it',
        pageSize: 16,
        exhaustedRows: [],
        runClaim: async (_claim, scope) => {
            scope.commit();
            return { status: 'completed' };
        }
    }
];

function createRestoreFixture(input: RestoreFixtureInput): RestoreFixture {
    const engine = new InboxOutboxEngine();
    const batches = new ALWorkBatchTestObserver();
    const retained: ((outcome: ALWorkOutcome) => void)[] = [];
    const clock = { atMs: 10_000 };
    const storage = { readyAtMs: input.probedReadyAtMs };
    const pending: ALWorkClaim[] = [];
    const exhausted: ALWorkClaim[] = [];
    const released: string[] = [];
    const probes: ALWorkReadinessProbeDiagnostics[] = [];
    const wakeAtCalls: (number | undefined)[] = [];
    const timers = createManualTimers(0);
    let renewalsLose = false;
    const wakeAt = engine.wakeAt.bind(engine);
    vi.spyOn(engine, 'wakeAt').mockImplementation((taskId, readyAtMs) => {
        wakeAtCalls.push(readyAtMs);
        wakeAt(taskId, readyAtMs);
    });
    const workLoop: ALWorkLoop = new ALWorkLoop({
        timers,
        workerId: 'restore-worker',
        batchObservations: batches.batchObservations,
        port: {
            ...fakePort({ claims: [], onRelease: (claim, outcome) => released.push(`${claim.entry.key.contextId}:${outcome.status}`) }),
            claim: async ({ maxCount }) => pending.splice(0, maxCount),
            finalizeExhausted: async (maxCount) => exhausted.splice(0, maxCount),
            renewAll: async (leases) => new Map(renewalsLose ? [] : leases.map((lease) => [toKeyAsString(lease.entry.key), lease]))
        },
        queueEngine: engine,
        ownsQueueEngine: false,
        clock: { nowMs: () => clock.atMs },
        pageSize: input.pageSize,
        readinessMemoryMs: input.readinessMemoryMs,
        readNextReadyAtMs: async () => storage.readyAtMs,
        selectReady: async (p, size) => toTestALWorkReadySelection(await p.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() })),
        claimSuccessor: undefined,
        runClaim: (claim) =>
            input.runClaim(claim, {
                engine,
                commit: () => workLoop.committed({ dueByMs: clock.atMs, writtenKeys: [] }),
                claimCommitted: () => workLoop.claimCommitted(),
                retain: () => new Promise<ALWorkOutcome>((resolve) => retained.push(resolve)),
                loseClaims: async () => {
                    renewalsLose = true;
                    clock.atMs += HALF_FAKE_LEASE_MS;
                    await timers.advance(HALF_FAKE_LEASE_MS);
                }
            }),
        diagnostics: (event) => collectProbe(probes, event)
    });
    onTestFinished(async () => {
        for (const release of retained) {
            release({ status: 'completed' });
        }
        const outcomes = await Promise.allSettled([workLoop.dispose(), engine.stop()]);
        const failure = outcomes.find((outcome) => outcome.status === 'rejected');
        if (failure?.status === 'rejected') {
            throw failure.reason;
        }
    });
    return { workLoop, engine, clock, storage, pending, exhausted, released, probes, wakeAtCalls, batches };
}

/** One row this owner wrote, due now, and announced, and the batch its commit runs, to the end. */
async function commitRow(fixture: RestoreFixture, effectId: string): Promise<void> {
    await commitRowWriting(fixture, effectId, { dueByMs: fixture.clock.atMs, writtenKeys: [toFakeALWorkKey(effectId)] });
}

/** One row the queue hands the batch, from a commit that says it wrote `written`. */
async function commitRowWriting(
    fixture: RestoreFixture,
    effectId: string,
    written: ALWorkCommittedRows
): Promise<void> {
    fixture.pending.push(toFakeALWorkClaim(effectId));
    fixture.workLoop.committed(written);
    await fixture.batches.waitForPublishedBatches();
}

describe('ALWorkLoop readiness restore', () => {
    it('restores the answer its commit suspended once a clean batch ends, at its own age, and hands its due time to the engine', async () => {
        const fixture = createRestoreFixture({
            pageSize: 16,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            probedReadyAtMs: 15_000,
            runClaim: async () => ({ status: 'completed' })
        });
        await fixture.workLoop.ready();
        await fixture.engine.runOnce();
        expect(fixture.probes.map((probe) => probe.cause)).toEqual(['no-memory']);

        fixture.clock.atMs = 12_000;
        await commitRow(fixture, 'clean-row');
        expect(fixture.released).toEqual(['clean-row:completed']);
        // The selection advertised no time of its own, so the engine is handed the restored one.
        expect(fixture.wakeAtCalls.at(-1)).toBe(15_000);
        for (let round = 0; round < 25; round += 1) {
            await fixture.engine.runOnce();
        }
        expect(fixture.probes).toHaveLength(1);

        // The answer was taken at 10 000, not when the batch restored it, so it ages out on time.
        fixture.clock.atMs = 10_000 + AL_WORK_READINESS_MEMORY_MS;
        await fixture.engine.runOnce();
        expect(fixture.probes.map((probe) => probe.cause)).toEqual(['no-memory', 'age-bound']);
    });

    it.each(UNCLEAN_BATCHES)('probes after a batch with $name, naming the commit', async (unclean) => {
        const fixture = createRestoreFixture({
            pageSize: unclean.pageSize,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            probedReadyAtMs: undefined,
            runClaim: unclean.runClaim
        });
        await fixture.workLoop.ready();
        await fixture.engine.runOnce();
        fixture.exhausted.push(...unclean.exhaustedRows.map((effectId) => toFakeALWorkClaim(effectId)));

        await commitRow(fixture, 'unclean-row');
        await fixture.engine.runOnce();

        expect(fixture.probes.map((probe) => probe.cause)).toEqual(['no-memory', 'own-commit']);
    });

    it.each([
        { name: 'a row due only after its batch started', written: { dueByMs: 10_001, writtenKeys: [toFakeALWorkKey('sent-row')] } },
        { name: 'work it cannot describe', written: AL_WORK_UNDESCRIBED_COMMIT }
    ])('probes after a clean batch whose commit wrote $name', async ({ written }) => {
        const fixture = createRestoreFixture({
            pageSize: 16,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            probedReadyAtMs: undefined,
            runClaim: async () => ({ status: 'completed' })
        });
        await fixture.workLoop.ready();
        await fixture.engine.runOnce();

        // A receipted send writes its acknowledgement timeout beside the send: the batch completes the
        // send, and the timeout row it never saw is due later.
        await commitRowWriting(fixture, 'sent-row', written);
        await fixture.engine.runOnce();

        expect(fixture.released).toEqual(['sent-row:completed']);
        expect(fixture.probes.map((probe) => probe.cause)).toEqual(['no-memory', 'own-commit']);
    });

    it('probes after a clean batch that claimed none of the rows its commit wrote', async () => {
        const fixture = createRestoreFixture({
            pageSize: 16,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            probedReadyAtMs: undefined,
            runClaim: async () => ({ status: 'completed' })
        });
        await fixture.workLoop.ready();
        await fixture.engine.runOnce();

        // The queue claims by its own clock, which lags this owner's: the commit's batch claims
        // nothing although the commit wrote a row due now, and the row appears to the next read.
        fixture.workLoop.committed({ dueByMs: fixture.clock.atMs, writtenKeys: [toFakeALWorkKey('lagging-row')] });
        await fixture.batches.waitForPublishedBatches();
        expect(fixture.released).toEqual([]);
        fixture.pending.push(toFakeALWorkClaim('lagging-row'));
        fixture.storage.readyAtMs = fixture.clock.atMs;
        await fixture.engine.runOnce();
        await fixture.batches.waitForPublishedBatches();

        expect(fixture.probes.map((probe) => [probe.cause, probe.readyAtMs])).toEqual([
            ['no-memory', 'none'],
            ['own-commit', 10_000]
        ]);
        expect(fixture.released).toEqual(['lagging-row:completed']);
    });

    it('probes after a clean batch that left a row its commit wrote unclaimed, though all were due', async () => {
        const fixture = createRestoreFixture({
            pageSize: 16,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            probedReadyAtMs: undefined,
            runClaim: async () => ({ status: 'completed' })
        });
        await fixture.workLoop.ready();
        await fixture.engine.runOnce();

        // The commit dispatched at 10 000 and wrote one row due then and one due at 10 500; it hands
        // them over at 11 000, and the queue returns only the first to the batch.
        fixture.clock.atMs = 11_000;
        await commitRowWriting(fixture, 'due-row', {
            dueByMs: 10_500,
            writtenKeys: [toFakeALWorkKey('due-row'), toFakeALWorkKey('later-row')]
        });
        await fixture.engine.runOnce();

        expect(fixture.released).toEqual(['due-row:completed']);
        expect(fixture.probes.map((probe) => probe.cause)).toEqual(['no-memory', 'own-commit']);
    });

    it('probes after a clean batch that claimed another row in place of the one its commit wrote', async () => {
        const fixture = createRestoreFixture({
            pageSize: 16,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            probedReadyAtMs: undefined,
            runClaim: async () => ({ status: 'completed' })
        });
        await fixture.workLoop.ready();
        await fixture.engine.runOnce();

        // The queue claims by its own clock, which lags this owner's: the batch claims a lapsed lease
        // another sweep recovered, not the row the commit wrote, which appears to the next read.
        fixture.pending.push(toFakeALWorkClaim('substitute-row'));
        fixture.workLoop.committed({ dueByMs: fixture.clock.atMs, writtenKeys: [toFakeALWorkKey('own-row')] });
        await fixture.batches.waitForPublishedBatches();
        expect(fixture.released).toEqual(['substitute-row:completed']);
        fixture.pending.push(toFakeALWorkClaim('own-row'));
        fixture.storage.readyAtMs = fixture.clock.atMs;
        await fixture.engine.runOnce();
        await fixture.batches.waitForPublishedBatches();

        expect(fixture.probes.map((probe) => [probe.cause, probe.readyAtMs])).toEqual([
            ['no-memory', 'none'],
            ['own-commit', 10_000]
        ]);
        expect(fixture.released).toEqual(['substitute-row:completed', 'own-row:completed']);
    });

    it('restores after a clean batch that claimed and completed every row its commit wrote', async () => {
        const fixture = createRestoreFixture({
            pageSize: 16,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            probedReadyAtMs: undefined,
            runClaim: async () => ({ status: 'completed' })
        });
        await fixture.workLoop.ready();
        await fixture.engine.runOnce();

        // Both rows the commit wrote were due by the time it handed them over, and the batch takes both.
        fixture.clock.atMs = 11_000;
        fixture.pending.push(toFakeALWorkClaim('first-row'));
        await commitRowWriting(fixture, 'second-row', {
            dueByMs: 10_500,
            writtenKeys: [toFakeALWorkKey('first-row'), toFakeALWorkKey('second-row')]
        });
        for (let round = 0; round < 25; round += 1) {
            await fixture.engine.runOnce();
        }

        expect(fixture.released).toEqual(['first-row:completed', 'second-row:completed']);
        expect(fixture.probes.map((probe) => probe.cause)).toEqual(['no-memory']);
    });

    it('probes after a batch during which a claim an earlier batch retained released', async () => {
        let settleHeld: ((outcome: ALWorkOutcome) => void) | undefined;
        const held = new Promise<ALWorkOutcome>((resolve) => {
            settleHeld = resolve;
        });
        const fixture = createRestoreFixture({
            pageSize: 16,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            probedReadyAtMs: undefined,
            runClaim: async (claim) => {
                if (claim.entry.key.contextId === 'held-row') {
                    return { status: 'retained', settled: held };
                }
                settleHeld?.({ status: 'completed' });
                await new Promise((resolve) => setTimeout(resolve, 0));
                return { status: 'completed' };
            }
        });
        await fixture.workLoop.ready();
        onTestFinished(() => settleHeld?.({ status: 'completed' }));
        await commitRow(fixture, 'held-row');
        await fixture.engine.runOnce();
        expect(fixture.probes).toHaveLength(1);

        await commitRow(fixture, 'releasing-row');
        await vi.waitFor(() => expect(fixture.released).toEqual(['held-row:completed', 'releasing-row:completed']));
        await fixture.engine.runOnce();

        expect(fixture.probes.map((probe) => probe.cause)).toEqual(['no-memory', 'own-commit']);
    });

    it('probes after a clean batch whose suspended answer had come due before the batch started', async () => {
        const fixture = createRestoreFixture({
            pageSize: 16,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            probedReadyAtMs: 12_000,
            runClaim: async () => ({ status: 'completed' })
        });
        await fixture.workLoop.ready();
        await fixture.engine.runOnce();
        fixture.storage.readyAtMs = undefined;

        // Restoring a due answer would start a batch that claims nothing, on every engine round.
        fixture.clock.atMs = 12_000;
        await commitRow(fixture, 'late-row');
        await fixture.engine.runOnce();

        expect(fixture.probes.map((probe) => probe.cause)).toEqual(['no-memory', 'own-commit']);
    });

    it('probes every round as before when its answers never stand, and hands the engine only the selection\'s time', async () => {
        const fixture = createRestoreFixture({
            pageSize: 16,
            readinessMemoryMs: AL_WORK_PROBE_EVERY_ROUND,
            probedReadyAtMs: 15_000,
            runClaim: async () => ({ status: 'completed' })
        });
        await fixture.workLoop.ready();
        await fixture.engine.runOnce();

        await commitRow(fixture, 'inbound-row');
        expect(fixture.wakeAtCalls.at(-1)).toBeUndefined();
        for (let round = 0; round < 3; round += 1) {
            await fixture.engine.runOnce();
        }

        expect(fixture.probes.map((probe) => probe.cause))
            .toEqual(['no-memory', 'own-commit', 'age-bound', 'age-bound']);
    });

    it('finds a row another tab wrote, unannounced, once the restored answer reaches its age bound', async () => {
        let nowMs = 10_000;
        const claimed: string[] = [];
        const queue = new InMemoryQueueBox();
        const engine = new InboxOutboxEngine();
        onTestFinished(() => engine.stop());
        const batches = new ALWorkBatchTestObserver();
        const workLoop = new ALWorkLoop({
            timers: createManualTimers(0),
            workerId: 'foreign-row-worker',
            batchObservations: batches.batchObservations,
            port: createALWorkQueuePort({
                queue,
                workTypes: AL_TEST_TYPES,
                leaseMs: 30_000,
                nowMs: () => nowMs,
                random: () => 0.5,
                leaseRecovery: { kind: 'every-batch' }
            }),
            queueEngine: engine,
            ownsQueueEngine: false,
            clock: { nowMs: () => nowMs },
            pageSize: 16,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            readNextReadyAtMs: () => readTestALWorkReadyAtMs(queue, AL_TEST_TYPES, nowMs),
            selectReady: async (claimable, size) =>
                toTestALWorkReadySelection(await claimable.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() })),
            claimSuccessor: undefined,
            runClaim: async (claim) => {
                claimed.push(claim.entry.key.contextId);
                return { status: 'completed' };
            },
            diagnostics: undefined
        });
        onTestFinished(() => workLoop.dispose());
        await workLoop.ready();
        await engine.runOnce();

        nowMs = 11_000;
        await queue.enqueue(newWorkEntry('AL_TEST', 'own-row'));
        workLoop.committed({ dueByMs: nowMs, writtenKeys: [toFakeALWorkKey('own-row')] });
        await batches.waitForPublishedBatches();
        expect(claimed).toEqual(['own-row']);

        // No browser code announces another tab's write: the row reaches the queue and nothing else.
        await queue.enqueue(newWorkEntry('AL_TEST', 'foreign-row'));
        nowMs = 10_000 + AL_WORK_READINESS_MEMORY_MS - 1;
        await engine.runOnce();
        await batches.waitForPublishedBatches();
        expect(claimed).toEqual(['own-row']);

        nowMs = 10_000 + AL_WORK_READINESS_MEMORY_MS;
        await engine.runOnce();
        await batches.waitForPublishedBatches();
        expect(claimed).toEqual(['own-row', 'foreign-row']);
    });
});

describe('ALWorkLoop readiness invalidation label', () => {
    it('names the probe after a discarded one with the invalidation that discarded it', async () => {
        const probes: ALWorkReadinessProbeDiagnostics[] = [];
        const pending: ALWorkClaim[] = [];
        let releaseProbe: (() => void) | undefined;
        let gateNextProbe = false;
        const engine = new InboxOutboxEngine();
        onTestFinished(() => engine.stop());
        const workLoop = new ALWorkLoop({
            timers: createManualTimers(0),
            workerId: 'discarded-probe-worker',
            port: { ...fakePort({ claims: [], onRelease: () => {} }), claim: async ({ maxCount }) => pending.splice(0, maxCount) },
            queueEngine: engine,
            ownsQueueEngine: false,
            clock: { nowMs: () => 10_000 },
            pageSize: 16,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            readNextReadyAtMs: async () => {
                if (gateNextProbe) {
                    gateNextProbe = false;
                    await new Promise<void>((resolve) => {
                        releaseProbe = resolve;
                    });
                }
                return undefined;
            },
            selectReady: async (p, size) => toTestALWorkReadySelection(await p.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() })),
            claimSuccessor: undefined,
            runClaim: async () => ({ status: 'completed' }),
            diagnostics: (event) => collectProbe(probes, event)
        });
        onTestFinished(() => workLoop.dispose());
        onTestFinished(() => releaseProbe?.());
        await workLoop.ready();
        await engine.runOnce();

        engine.wakeAfterExternalWrite(AL_TEST_TYPES);
        gateNextProbe = true;
        const probing = engine.runOnce();
        await vi.waitFor(() => expect(releaseProbe).toBeDefined());

        // The commit lands while the external wake's probe is reading: that answer is discarded, and
        // the commit, not the wake the discarded probe already reported, owes the next one.
        pending.push(toFakeALWorkClaim('mid-probe-row'));
        workLoop.committed({ dueByMs: 10_000, writtenKeys: [toFakeALWorkKey('mid-probe-row')] });
        await new Promise((resolve) => setTimeout(resolve, 0));
        releaseProbe?.();
        await probing;
        await engine.runOnce();

        expect(probes.map((probe) => probe.cause)).toEqual(['no-memory', 'external-wake', 'own-commit']);
    });

    it('labels a probe no-memory once the probe before it took the invalidation and failed', async () => {
        const probes: ALWorkReadinessProbeDiagnostics[] = [];
        let failNextProbe = false;
        const engine = new InboxOutboxEngine();
        const workLoop = new ALWorkLoop({
            timers: createManualTimers(0),
            workerId: 'failed-probe-worker',
            port: fakePort({ claims: [], onRelease: () => {} }),
            queueEngine: engine,
            ownsQueueEngine: false,
            clock: { nowMs: () => 10_000 },
            pageSize: 16,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            readNextReadyAtMs: async () => {
                if (failNextProbe) {
                    failNextProbe = false;
                    throw new Error('storage unavailable');
                }
                return undefined;
            },
            selectReady: async () => toTestALWorkReadySelection([]),
            claimSuccessor: undefined,
            runClaim: async () => ({ status: 'completed' }),
            diagnostics: (event) => collectProbe(probes, event)
        });
        const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            await workLoop.ready();
            await engine.runOnce();

            engine.wakeAfterExternalWrite(AL_TEST_TYPES);
            failNextProbe = true;
            await engine.runOnce();
            await engine.runOnce();

            // The failed read reported nothing, and the wake it answered is spent: the retry is no
            // wake's probe, only an owner with no answer at all.
            expect(probes.map((probe) => probe.cause)).toEqual(['no-memory', 'no-memory']);
        }
        finally {
            const cleanup = await Promise.allSettled([workLoop.dispose(), engine.stop()]);
            consoleErrorSpy.mockRestore();
            const failure = cleanup.find((outcome) => outcome.status === 'rejected');
            if (failure?.status === 'rejected') {
                throw failure.reason;
            }
        }
    });
});
