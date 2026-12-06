import { Temporal } from '@js-temporal/polyfill';
import { expect, onTestFinished } from 'vitest';

import {
    AL_WORK_READINESS_MEMORY_MS,
    ALWorkHandler,
    type ALWorkBatchDiagnostics
} from '@shared/alm/work/al-work-handler.ts';
import { createALWorkQueuePort, type ALWorkOutcome, type ALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';
import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import { createManualTimers, type ManualTimers } from '../../resilience/manual-timers.ts';
import { newWorkEntry, readTestALWorkReadyAtMs, toTestALWorkReadySelection } from './al-work-test-entries.ts';

const AL_TEST_TYPES: ReadonlySet<string> = new Set(['AL_TEST']);
const NOW_MS = 10_000;
export const MAX_RUNS = 3;

export interface ExpediteHarness {
    readonly handler: ALWorkHandler;
    /** The timers the handler's turn bound runs on, moved by hand. */
    readonly timers: ManualTimers;
    readonly queue: InMemoryQueueBox;
    readonly port: ALWorkQueuePort;
    /** What a row's claim answers on each run; a row named nowhere completes. */
    readonly answers: Map<string, () => ALWorkOutcome>;
    /** Each row read for an expedited claim and each claim run, in order: `read:<id>` and `run:<id>`; a test's turns add theirs. */
    readonly log: string[];
    /** Each claim run as the handler states it to the run: `<id>` with whether it is expedited, and its run number. */
    readonly claimRuns: string[];
    /** Each batch's end as the handler states it. */
    readonly batches: ALWorkBatchDiagnostics[];
    /** Holds the claim of a row until the returned gate opens. */
    hold(effectId: string): () => void;
}

export function createExpediteHarness(pageSize: number): ExpediteHarness {
    const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(NOW_MS));
    const log: string[] = [];
    const claimRuns: string[] = [];
    const batches: ALWorkBatchDiagnostics[] = [];
    const gates = new Map<string, Promise<void>>();
    const answers = new Map<string, () => ALWorkOutcome>();
    const queuePort = createALWorkQueuePort({
        queue,
        workTypes: AL_TEST_TYPES,
        leaseMs: 30_000,
        nowMs: () => NOW_MS,
        random: () => 0.5,
        leaseRecovery: { kind: 'every-batch' }
    });
    const port: ALWorkQueuePort = {
        ...queuePort,
        readEntry: async (key) => {
            log.push(`read:${key.contextId}`);
            return await queuePort.readEntry(key);
        }
    };
    const engine = new InboxOutboxEngine();
    onTestFinished(() => engine.stop());
    const timers = createManualTimers(0);
    const handler = new ALWorkHandler({
        timers,
        workerId: 'expedite-worker',
        port,
        queueEngine: engine,
        ownsQueueEngine: false,
        clock: { nowMs: () => NOW_MS },
        pageSize,
        readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
        readNextReadyAtMs: () => readTestALWorkReadyAtMs(queue, AL_TEST_TYPES, NOW_MS),
        selectReady: async (claimable, size) =>
            toTestALWorkReadySelection(await claimable.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() })),
        claimSuccessor: undefined,
        runClaim: async (claim) => {
            log.push(`run:${claim.entry.key.contextId}`);
            const { expedited, run } = handler.getClaimRun(claim.entry.key);
            claimRuns.push(`${claim.entry.key.contextId}:${expedited ? 'expedited' : 'claimed'}:${run}`);
            await gates.get(claim.entry.key.contextId);
            return answers.get(claim.entry.key.contextId)?.() ?? { status: 'completed' };
        },
        diagnostics: (event) => {
            if (event.kind === 'work-batch') {
                batches.push(event);
            }
        }
    });
    onTestFinished(() => handler.dispose());
    return {
        handler,
        timers,
        queue,
        port,
        answers,
        log,
        claimRuns,
        batches,
        hold: (effectId) => {
            const gate = Promise.withResolvers<void>();
            gates.set(effectId, gate.promise);
            return () => gate.resolve();
        }
    };
}

/** Retains a row while the batch runs and names it for the batch's next claim, as an owner's commit does. */
export async function retainExpedited(harness: ExpediteHarness, effectIds: readonly string[]): Promise<void> {
    const entries = effectIds.map((effectId) => newWorkEntry('AL_TEST', effectId));
    for (const entry of entries) {
        await harness.port.retainIfAbsent(entry);
    }
    harness.handler.expedite(entries.map((entry) => entry.key), MAX_RUNS);
    harness.handler.committed(AL_WORK_UNDESCRIBED_COMMIT);
}

export async function startBatchHeldOn(harness: ExpediteHarness, effectId: string): Promise<() => void> {
    const open = harness.hold(effectId);
    await harness.port.retainIfAbsent(newWorkEntry('AL_TEST', effectId));
    harness.handler.committed(AL_WORK_UNDESCRIBED_COMMIT);
    await expect.poll(() => harness.log).toContain(`run:${effectId}`);
    return open;
}
