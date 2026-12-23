import { Temporal } from '@js-temporal/polyfill';
import { onTestFinished } from 'vitest';

import { AL_OUTBOUND_WORK_LEASE_MS } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import {
    AL_WORK_READINESS_MEMORY_MS,
    ALWorkLoop,
    type ALWorkAttemptResult,
    type ALWorkBatchDiagnostics
} from '@shared/alm/work/al-work-loop.ts';
import {
    createALWorkQueuePort,
    type ALWorkClaim,
    type ALWorkQueuePort,
    type ALWorkRelease
} from '@shared/alm/work/al-work-queue-port.ts';
import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus, toKeyAsString } from '@shared/queuebox/ResourceEntry.ts';

import { createManualTimers, type ManualTimers } from '../../resilience/manual-timers.ts';
import { createEngine, newWorkEntry, readTestALWorkReadyAtMs, toTestALWorkReadySelection } from './al-work-test-entries.ts';

const AL_TEST_TYPES: ReadonlySet<string> = new Set(['AL_TEST']);

export interface NotReadyBatchInput {
    readonly rows: readonly string[];
    readonly leaseMs: number;
    /** The row another owner completes before the first renewal, so every renewal answers its lease as lost; none when undefined. */
    readonly lostRow: string | undefined;
    /** The rows whose claims start as one claim group, before the batch runs any claim. */
    readonly groupedRows: readonly string[];
    /** A completion that names a succession names the row the batch claims in its place. */
    readonly runClaim: (claim: ALWorkClaim, batch: NotReadyBatch) => Promise<ALWorkAttemptResult<string>>;
}

/** What a case that scripts only its rows and their answers spreads into its input. */
export const NOT_READY_BATCH_DEFAULTS = {
    leaseMs: AL_OUTBOUND_WORK_LEASE_MS,
    lostRow: undefined,
    groupedRows: []
} as const satisfies Partial<NotReadyBatchInput>;

export interface NotReadyBatch {
    readonly workLoop: ALWorkLoop<string>;
    readonly timers: ManualTimers;
    readonly queue: InMemoryQueueBox;
    /** Each claim run, in order, by its row. */
    readonly runs: string[];
    /** Each claim run as the work loop states it to the run: `<row>:<expedited or claimed>:<run number>`. */
    readonly claimRuns: string[];
    /** Each `releaseAll` the loop asked the port for, the empty ones included. */
    readonly flushes: ALWorkRelease[][];
    /** Each other queue call the loop made once its selection was reserved, by name. */
    readonly otherQueueCalls: string[];
}

export interface NotReadyBatchEnd extends NotReadyBatch {
    readonly ended: ALWorkBatchDiagnostics;
}

/** One batch over the real port and the in-memory queue, on a clock the case moves; answers the batch's end. */
export async function runNotReadyBatch(input: NotReadyBatchInput): Promise<NotReadyBatchEnd> {
    const timers = createManualTimers(Date.now() + 1_000);
    const nowMs = () => timers.nowMs();
    const queue = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(nowMs()));
    const flushes: ALWorkRelease[][] = [];
    const otherQueueCalls: string[] = [];
    const runs: string[] = [];
    const claimRuns: string[] = [];
    const ended = Promise.withResolvers<ALWorkBatchDiagnostics>();
    const runLogged = async (claim: ALWorkClaim): Promise<ALWorkAttemptResult<string>> => {
        const row = claim.entry.key.contextId;
        const { expedited, run } = workLoop.getClaimRun(claim.entry.key);
        runs.push(row);
        claimRuns.push(`${row}:${expedited ? 'expedited' : 'claimed'}:${run}`);
        return await input.runClaim(claim, batch);
    };
    const workLoop: ALWorkLoop<string> = new ALWorkLoop<string>({
        timers,
        workerId: 'not-ready-batch',
        port: createLoggingPort({ input, queue, nowMs, flushes, otherQueueCalls }),
        queueEngine: createEngine(),
        ownsQueueEngine: false,
        clock: { nowMs },
        pageSize: 16,
        readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
        readNextReadyAtMs: () => readTestALWorkReadyAtMs(queue, AL_TEST_TYPES, nowMs()),
        selectReady: async (claimable) =>
            toTestALWorkReadySelection(
                await claimable.claim({ maxCount: input.rows.length, observedEntries: undefined, heldTypes: new Set() })
            ),
        claimSuccessor: {
            claim: async (port, row) => {
                const entry = await queue.getItem(newWorkEntry('AL_TEST', row).key);
                return entry === undefined ? undefined : (await port.claimObserved([entry]))[0];
            },
            untilBatchAgeMs: 60_000
        },
        runClaimGroup: (claims) =>
            new Map(
                claims
                    .filter((claim) => input.groupedRows.includes(claim.entry.key.contextId))
                    .map((claim) => [claim, runLogged(claim)])
            ),
        runClaim: runLogged,
        diagnostics: (event) => {
            if (event.kind === 'work-batch') {
                ended.resolve(event);
            }
        }
    });
    const batch: NotReadyBatch = { workLoop, timers, queue, runs, claimRuns, flushes, otherQueueCalls };
    onTestFinished(() => workLoop.dispose());
    for (const row of input.rows) {
        await queue.enqueueIfAbsent(newWorkEntry('AL_TEST', row));
    }
    workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
    return { ...batch, ended: await ended.promise };
}

interface LoggingPortInput {
    readonly input: NotReadyBatchInput;
    readonly queue: InMemoryQueueBox;
    readonly nowMs: () => number;
    readonly flushes: ALWorkRelease[][];
    readonly otherQueueCalls: string[];
}

/** The port the loop writes through: it keeps each release write and names every read, claim and renewal behind the selection. */
function createLoggingPort({ input, queue, nowMs, flushes, otherQueueCalls }: LoggingPortInput): ALWorkQueuePort {
    const queuePort = createALWorkQueuePort({
        queue,
        workTypes: AL_TEST_TYPES,
        leaseMs: input.leaseMs,
        nowMs,
        random: () => 0.5,
        leaseRecovery: { kind: 'every-batch' }
    });
    return {
        ...queuePort,
        releaseAll: async (releases) => {
            flushes.push([...releases]);
            await queuePort.releaseAll(releases);
        },
        claimObserved: async (entries) => {
            otherQueueCalls.push('claimObserved');
            return await queuePort.claimObserved(entries);
        },
        readEntry: async (key) => {
            otherQueueCalls.push('readEntry');
            return await queuePort.readEntry(key);
        },
        renewAll: async (leases) => {
            otherQueueCalls.push('renewAll');
            // A finished claim a renewal leaves out is read back, so the row is ended in the store itself.
            const lost = leases.find((lease) => lease.entry.key.contextId === input.lostRow);
            const row = lost === undefined ? undefined : await queue.getItem(lost.entry.key);
            if (row?.status === EntityStatus.RESERVED) {
                await queue.releaseEntries([{ entry: row, disposition: { status: EntityStatus.COMPLETED, delayMs: null } }]);
            }
            return new Map(
                leases
                    .filter((lease) => lease.entry.key.contextId !== input.lostRow)
                    .map((lease) => [toKeyAsString(lease.entry.key), lease])
            );
        }
    };
}

/** `<prefix>-01` to `<prefix>-<count>`. */
export function toNotReadyBatchRows(prefix: string, count: number): string[] {
    return Array.from({ length: count }, (_unused, index) => `${prefix}-${String(index + 1).padStart(2, '0')}`);
}
