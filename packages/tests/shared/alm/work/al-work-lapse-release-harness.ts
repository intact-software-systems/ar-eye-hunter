import { Temporal } from '@js-temporal/polyfill';
import { expect, onTestFinished, vi } from 'vitest';

import { ALStorageHealth } from '@shared/alm/storage/al-storage-health.ts';
import {
    AL_WORK_READINESS_MEMORY_MS,
    ALWorkLoop,
    type ALWorkBatchDiagnostics
} from '@shared/alm/work/al-work-loop.ts';
import {
    createALWorkQueuePort,
    type ALWorkClaim,
    type ALWorkOutcome,
    type ALWorkQueuePort
} from '@shared/alm/work/al-work-queue-port.ts';
import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { createManualTimers, type ManualTimers } from '../../resilience/manual-timers.ts';
import { createEngine, newWorkEntry, readTestALWorkReadyAtMs, toTestALWorkReadySelection } from './al-work-test-entries.ts';
import { createALWorkTestQueue, type ALTestQueueStorage } from './al-work-test-queue.ts';

const AL_TEST_TYPES: ReadonlySet<string> = new Set(['AL_TEST']);
export const LAPSE_RELEASE_LEASE_MS = 10_000;
/** What each release write that names rows takes on the work clock, with no timer running on the way. */
export const LAPSE_RELEASE_WRITE_MS = 7;
/** How long after its first run a `not-ready-once` row asks to be run again. */
export const LAPSE_RELEASE_NOT_READY_MS = 50;

/** How one row's claim answers. */
export interface LapseReleaseRow {
    /** Whether its run answers only once `finish(row)` or `open(row)` is called, instead of at once. */
    readonly held: boolean;
    /**
     * `not-ready-once` answers the row's first run at once as `not-ready` for `LAPSE_RELEASE_NOT_READY_MS` later,
     * whatever `held` says, and every later run as `completed`.
     */
    readonly answer: 'completed' | 'retry' | 'throws' | 'not-ready-once';
    /** The row's expiry, this long after the harness started; undefined leaves the row its own. */
    readonly expiresAfterMs: number | undefined;
}

export const FINISHED_ROW: LapseReleaseRow = { held: false, answer: 'completed', expiresAfterMs: undefined };
export const HELD_ROW: LapseReleaseRow = { held: true, answer: 'completed', expiresAfterMs: undefined };

export interface LapseReleaseHarnessInput {
    readonly storage: ALTestQueueStorage;
    readonly rows: Readonly<Record<string, LapseReleaseRow>>;
    /** Starts every selected claim's attempt at once, as one claim group. */
    readonly grouped: boolean;
    /** The row the first batch's exhaustion sweep reserves for finalization. */
    readonly finalized: string | undefined;
    /** What each selection takes on the work clock: its claims are held this long after that sweep's. */
    readonly selectionMs: number;
}

/**
 * One real work loop over a real queue and the real work-queue port, on a clock moved by hand. With `selectionMs` 0,
 * every selected claim is reserved at 0 s on a 10 s lease: its renewals come every 5 s, the last at 50 s, and the renewal at 55 s is the
 * one that would let it lapse at its hold ceiling, with its last lease ending at 60 s.
 */
export interface LapseReleaseHarness {
    readonly workLoop: ALWorkLoop;
    /** Each claim run, in order. */
    readonly runs: string[];
    /** Each release write that named rows, as `<seconds since the start>:<rows>`; a rejected one as `<seconds>:rejected:<rows>`. */
    readonly releaseWrites: string[];
    /** Each renewal asked, as `<seconds since the start>:<rows>`. */
    readonly renewals: string[];
    readonly batches: ALWorkBatchDiagnostics[];
    /** Runs one batch and resolves at its end. */
    runBatch(): Promise<ALWorkBatchDiagnostics>;
    /** Resolves once the claim of `row` runs. */
    running(row: string): Promise<void>;
    /** Lets the held claim of `row` answer. */
    open(row: string): void;
    /** Lets the held claim of `row` answer, and resolves once the batch ran its next claim or ended. */
    finish(row: string): Promise<void>;
    /** Moves the work clock to this long after the start, running every timer that falls due on the way. */
    advanceTo(msAfterStart: number): Promise<void>;
    readStatus(row: string): Promise<EntityStatus | undefined>;
    /** The rows another work owner's claim takes now. */
    claimElsewhere(): Promise<string[]>;
    /** Adds a row and names it expedited to the running batch. */
    expedite(row: string, answer: LapseReleaseRow): Promise<void>;
    /** Makes the next release write that names rows reject. */
    rejectNextRelease(): void;
    /** Holds every release write that names rows until the returned function is called. */
    holdReleases(): () => void;
    /** Holds the answer of every renewal, after the store renewed, until the returned function is called. */
    holdRenewalAnswers(): () => void;
    /** Makes the next read of a row reject. */
    rejectNextRowRead(): void;
    /** Moves the work clock, and the store's with it, ahead with no timer running on the way. */
    skip(ms: number): void;
    recoveryPointCount(): number;
    pendingTimerCount(): number;
}

/** What the harness's parts share: the clock, the queue, and what the test scripted and reads back. */
interface LapseReleaseState {
    readonly timers: ManualTimers;
    /** What the named release writes and `skip` have moved the work clock past the timers' own time. */
    readonly skipped: { ms: number; };
    readonly startMs: number;
    readonly queue: QueueBoxResourceEntryRepository;
    readonly rows: Map<string, LapseReleaseRow>;
    readonly gates: Map<string, PromiseWithResolvers<void>>;
    readonly runs: string[];
    readonly releaseWrites: string[];
    readonly renewals: string[];
    readonly batches: ALWorkBatchDiagnostics[];
    readonly batchEnds: ((event: ALWorkBatchDiagnostics) => void)[];
    rejectNextRelease: boolean;
    rejectNextRowRead: boolean;
    releaseGate: Promise<void>;
    renewalAnswerGate: Promise<void>;
}

export async function startLapseReleaseHarness(input: LapseReleaseHarnessInput): Promise<LapseReleaseHarness> {
    // A row stamps its own due time from the wall clock as it is built, so the work clock starts past it.
    const timers = createManualTimers(Date.now() + 1_000);
    const skipped = { ms: 0 };
    const state: LapseReleaseState = {
        timers,
        skipped,
        startMs: timers.nowMs(),
        queue: await createALWorkTestQueue(
            input.storage,
            () => Temporal.Instant.fromEpochMilliseconds(timers.nowMs() + skipped.ms)
        ),
        rows: new Map(Object.entries(input.rows)),
        gates: new Map(),
        runs: [],
        releaseWrites: [],
        renewals: [],
        batches: [],
        batchEnds: [],
        rejectNextRelease: false,
        rejectNextRowRead: false,
        releaseGate: Promise.resolve(),
        renewalAnswerGate: Promise.resolve()
    };
    const storageHealth = new ALStorageHealth({ storeId: 'lapse-release', storage: () => undefined });
    const recoveryPoints = vi.spyOn(storageHealth, 'recordRecoveryPoint');
    const workLoop = createLapseReleaseLoop(state, input, storageHealth);
    onTestFinished(async () => {
        state.rows.forEach((_, row) => getGate(state, row).resolve());
        await workLoop.dispose();
    });
    for (const [row, answer] of state.rows) {
        await enqueueRow(state, row, answer);
    }
    if (input.finalized !== undefined) {
        await enqueueRow(state, input.finalized, FINISHED_ROW);
    }
    return {
        ...toLapseReleaseControls(state, workLoop),
        recoveryPointCount: () => recoveryPoints.mock.calls.length
    };
}

function toLapseReleaseControls(
    state: LapseReleaseState,
    workLoop: ALWorkLoop
): Omit<LapseReleaseHarness, 'recoveryPointCount'> {
    const { runs, batches, timers } = state;
    return {
        workLoop,
        runs,
        releaseWrites: state.releaseWrites,
        renewals: state.renewals,
        batches,
        runBatch: () => {
            const ended = new Promise<ALWorkBatchDiagnostics>((resolve) => state.batchEnds.push(resolve));
            workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
            return ended;
        },
        running: async (row) => await vi.waitFor(() => expect(runs).toContain(row), { interval: 1 }),
        open: (row) => getGate(state, row).resolve(),
        finish: async (row) => {
            const ran = runs.length;
            const ended = batches.length;
            getGate(state, row).resolve();
            await vi.waitFor(() => expect(runs.length > ran || batches.length > ended).toBe(true), { interval: 1 });
        },
        advanceTo: (msAfterStart) => timers.advanceTo(state.startMs + msAfterStart),
        readStatus: async (row) => {
            const entry = await state.queue.getItem(newWorkEntry('AL_TEST', row).key);
            return entry?.status;
        },
        claimElsewhere: async () =>
            (await createQueuePort(state).claim({ maxCount: 16, observedEntries: undefined, heldTypes: new Set() }))
                .map((claim) => claim.entry.key.contextId),
        expedite: async (row, answer) => {
            state.rows.set(row, answer);
            await enqueueRow(state, row, answer);
            workLoop.expedite([newWorkEntry('AL_TEST', row).key], 1);
            workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
        },
        rejectNextRelease: () => {
            state.rejectNextRelease = true;
        },
        holdReleases: () => {
            const held = Promise.withResolvers<void>();
            state.releaseGate = held.promise;
            // A case that fails while it holds the writes must not leave the loop's disposal waiting for them.
            onTestFinished(() => held.resolve());
            return () => held.resolve();
        },
        holdRenewalAnswers: () => {
            const held = Promise.withResolvers<void>();
            state.renewalAnswerGate = held.promise;
            // A case that fails while it holds the answers must not leave the loop's disposal waiting for them.
            onTestFinished(() => held.resolve());
            return () => held.resolve();
        },
        rejectNextRowRead: () => {
            state.rejectNextRowRead = true;
        },
        skip: (ms) => {
            state.skipped.ms += ms;
        },
        pendingTimerCount: () => timers.pendingCount()
    };
}

function readNowMs(state: LapseReleaseState): number {
    return state.timers.nowMs() + state.skipped.ms;
}

function getGate(state: LapseReleaseState, row: string): PromiseWithResolvers<void> {
    const gate = state.gates.get(row) ?? Promise.withResolvers<void>();
    state.gates.set(row, gate);
    return gate;
}

async function enqueueRow(state: LapseReleaseState, row: string, answer: LapseReleaseRow): Promise<void> {
    const entry = newWorkEntry('AL_TEST', row);
    const expiryTs = answer.expiresAfterMs === undefined
        ? entry.audit.expiryTs
        : Temporal.Instant.fromEpochMilliseconds(state.startMs + answer.expiresAfterMs);
    await state.queue.enqueueIfAbsent({ ...entry, audit: { ...entry.audit, expiryTs } });
}

function createQueuePort(state: LapseReleaseState): ALWorkQueuePort {
    return createALWorkQueuePort({
        queue: state.queue,
        workTypes: AL_TEST_TYPES,
        leaseMs: LAPSE_RELEASE_LEASE_MS,
        nowMs: () => readNowMs(state),
        random: () => 0.5,
        leaseRecovery: { kind: 'every-batch' }
    });
}

/**
 * The port the loop writes through: it logs, times, rejects and holds the release writes that name rows, logs each
 * renewal and holds its answer, and rejects a row read.
 */
function createLoggingPort(state: LapseReleaseState, finalized: string | undefined): ALWorkQueuePort {
    const port = createQueuePort(state);
    const toRows = (entries: readonly { readonly entry: ResourceEntry; }[]) => entries.map(({ entry }) => entry.key.contextId).join(',');
    const toSeconds = () => ((readNowMs(state) - state.startMs) / 1_000).toFixed(1);
    let sweepLeft = finalized !== undefined;
    return {
        ...port,
        finalizeExhausted: async () => {
            if (!sweepLeft || finalized === undefined) {
                return [];
            }
            sweepLeft = false;
            return await port.claimObserved([(await port.readEntry(newWorkEntry('AL_TEST', finalized).key))!]);
        },
        renewAll: async (leases) => {
            state.renewals.push(`${toSeconds()}:${toRows(leases)}`);
            const renewed = await port.renewAll(leases);
            await state.renewalAnswerGate;
            return renewed;
        },
        readEntry: async (key) => {
            if (state.rejectNextRowRead) {
                state.rejectNextRowRead = false;
                throw new Error('The store did not answer the read');
            }
            return await port.readEntry(key);
        },
        releaseAll: async (releases) => {
            const rows = toRows(releases.map((release) => release.claim));
            if (releases.length > 0 && state.rejectNextRelease) {
                state.rejectNextRelease = false;
                state.releaseWrites.push(`${toSeconds()}:rejected:${rows}`);
                throw new Error('The store did not answer the release');
            }
            if (releases.length > 0) {
                state.releaseWrites.push(`${toSeconds()}:${rows}`);
                state.skipped.ms += LAPSE_RELEASE_WRITE_MS;
                await state.releaseGate;
            }
            await port.releaseAll(releases);
        }
    };
}

function createLapseReleaseLoop(
    state: LapseReleaseState,
    input: LapseReleaseHarnessInput,
    storageHealth: ALStorageHealth
): ALWorkLoop {
    const answerClaim = async (claim: ALWorkClaim): Promise<ALWorkOutcome> => {
        const row = claim.entry.key.contextId;
        state.runs.push(row);
        const answer = state.rows.get(row) ?? FINISHED_ROW;
        if (answer.answer === 'not-ready-once' && state.runs.filter((ran) => ran === row).length === 1) {
            return { status: 'not-ready', readyAtMs: readNowMs(state) + LAPSE_RELEASE_NOT_READY_MS };
        }
        if (answer.held) {
            await getGate(state, row).promise;
        }
        if (answer.answer === 'throws') {
            throw new Error('The claim threw');
        }
        return { status: answer.answer === 'not-ready-once' ? 'completed' : answer.answer };
    };
    return new ALWorkLoop({
        timers: state.timers,
        workerId: 'lapse-release-worker',
        port: createLoggingPort(state, input.finalized),
        queueEngine: createEngine(),
        ownsQueueEngine: false,
        clock: { nowMs: () => readNowMs(state) },
        pageSize: 16,
        readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
        readNextReadyAtMs: () => readTestALWorkReadyAtMs(state.queue, AL_TEST_TYPES, readNowMs(state)),
        selectReady: async (claimable, size) => {
            state.skipped.ms += input.selectionMs;
            return toTestALWorkReadySelection(
                await claimable.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() })
            );
        },
        claimSuccessor: undefined,
        runClaimGroup: input.grouped ? (claims) => new Map(claims.map((claim) => [claim, answerClaim(claim)])) : undefined,
        runClaim: answerClaim,
        storageHealth,
        diagnostics: (event) => {
            if (event.kind === 'work-batch') {
                state.batches.push(event);
                state.batchEnds.splice(0).forEach((resolve) => resolve(event));
            }
        }
    });
}
