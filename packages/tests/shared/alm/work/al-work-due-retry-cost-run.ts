import {
    AL_WORK_READINESS_MEMORY_MS,
    ALWorkLoop,
    type ALWorkAttemptResult,
    type ALWorkDiagnostics
} from '@shared/alm/work/al-work-loop.ts';
import {
    createALWorkQueuePort,
    type ALWorkClaim,
    type ALWorkQueuePort
} from '@shared/alm/work/al-work-queue-port.ts';
import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import { newWorkEntry, readTestALWorkReadyAtMs, toTestALWorkReadySelection } from './al-work-test-entries.ts';

/** How long a claim that answers not-ready asks to wait, as an outbound send that waits for its carrier does. */
const NOT_READY_MS = 50;
const LEASE_MS = 10_000;
const PAGE_SIZE = 16;

/** What one row's claims do: each works for `workMs`, and the first `notReadyAnswers` of them answer not-ready. */
export interface DueRetryRow {
    readonly workMs: number;
    readonly notReadyAnswers: number;
}

export interface DueRetryScenario {
    readonly name: string;
    /** Every row is due when the run starts; they are claimed in this order. */
    readonly rows: readonly DueRetryRow[];
}

export interface DueRetryFigures {
    /** The latest a row ran again after the instant its not-ready answer named; undefined when no row answered it. */
    readonly retryLatenessMaxMs: number | undefined;
    /** From the start of the run to the completion of a row that never answers not-ready; undefined without one. */
    readonly otherRowsP99Ms: number | undefined;
    readonly elapsedMs: number;
    readonly batches: number;
    /** The calls the work loop made to its queue port; the readiness probe reads the queue itself and is not counted. */
    readonly queueCalls: number;
}

export interface DueRetryRun {
    readonly completedRows: number;
    readonly figures: DueRetryFigures;
}

/** Drains the scenario's rows once from an empty queue, through its own work loop, port and engine on the real clock. */
export async function runDueRetryScenario(
    queue: QueueBoxResourceEntryRepository,
    typeId: string,
    scenario: DueRetryScenario
): Promise<DueRetryRun> {
    const rowsById = new Map(scenario.rows.map((row, index) => [`${typeId}-${String(index).padStart(4, '0')}`, row]));
    for (const rowId of rowsById.keys()) {
        await queue.enqueueIfAbsent(newWorkEntry(typeId, rowId));
    }
    const record = new DueRetryRecord(rowsById);
    const workLoop = createDueRetryWorkLoop(queue, typeId, record);
    try {
        await workLoop.ready();
        workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
        return await record.ended;
    }
    finally {
        await workLoop.dispose();
    }
}

/**
 * Runs the rows' claims as their scenario scripts them, and keeps what the figures are computed from. The run starts
 * with the record, before the work loop exists: a new loop may claim before it is asked to.
 */
class DueRetryRecord {
    private readonly runsById = new Map<string, number>();
    private readonly readyAtById = new Map<string, number>();
    private readonly retryLatenessMs: number[] = [];
    private readonly otherRowsDoneMs: number[] = [];
    private readonly endedRun = Promise.withResolvers<DueRetryRun>();
    private completedRows = 0;
    private batches = 0;
    private queueCalls = 0;
    private readonly rowsById: ReadonlyMap<string, DueRetryRow>;
    private readonly startedAt = performance.now();
    readonly ended = this.endedRun.promise;

    constructor(rowsById: ReadonlyMap<string, DueRetryRow>) {
        this.rowsById = rowsById;
    }

    countQueueCall(): void {
        this.queueCalls += 1;
    }

    async runClaim(claim: ALWorkClaim): Promise<ALWorkAttemptResult> {
        const rowId = claim.entry.key.contextId;
        const row = this.rowsById.get(rowId)!;
        const readyAtMs = this.readyAtById.get(rowId);
        if (readyAtMs !== undefined) {
            this.retryLatenessMs.push(Date.now() - readyAtMs);
        }
        const run = (this.runsById.get(rowId) ?? 0) + 1;
        this.runsById.set(rowId, run);
        if (row.workMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, row.workMs));
        }
        if (run <= row.notReadyAnswers) {
            const nextReadyAtMs = Date.now() + NOT_READY_MS;
            this.readyAtById.set(rowId, nextReadyAtMs);
            return { status: 'not-ready', readyAtMs: nextReadyAtMs };
        }
        if (row.notReadyAnswers === 0) {
            this.otherRowsDoneMs.push(performance.now() - this.startedAt);
        }
        this.completedRows += 1;
        return { status: 'completed' };
    }

    /** Ends the run with the batch that released its last row. */
    observe(event: ALWorkDiagnostics): void {
        if (event.kind !== 'work-batch') {
            return;
        }
        this.batches += 1;
        if (this.completedRows < this.rowsById.size) {
            return;
        }
        this.endedRun.resolve({
            completedRows: this.completedRows,
            figures: {
                retryLatenessMaxMs: computeNearestRank(this.retryLatenessMs, 1),
                otherRowsP99Ms: computeNearestRank(this.otherRowsDoneMs, 0.99),
                elapsedMs: performance.now() - this.startedAt,
                batches: this.batches,
                queueCalls: this.queueCalls
            }
        });
    }
}

function createDueRetryWorkLoop(
    queue: QueueBoxResourceEntryRepository,
    typeId: string,
    record: DueRetryRecord
): ALWorkLoop {
    const workTypes = new Set([typeId]);
    const port = createALWorkQueuePort({
        queue,
        workTypes,
        leaseMs: LEASE_MS,
        nowMs: Date.now,
        random: () => 0.5,
        leaseRecovery: { kind: 'every-batch' }
    });
    return new ALWorkLoop({
        timers: createDefaultTimers(),
        workerId: typeId,
        port: createCountingPort(port, () => record.countQueueCall()),
        queueEngine: new InboxOutboxEngine(),
        ownsQueueEngine: true,
        clock: { nowMs: Date.now },
        pageSize: PAGE_SIZE,
        readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
        readNextReadyAtMs: () => readTestALWorkReadyAtMs(queue, workTypes, Date.now()),
        selectReady: async (claimable, maxCount) =>
            toTestALWorkReadySelection(
                await claimable.claim({ maxCount, observedEntries: undefined, heldTypes: new Set() })
            ),
        claimSuccessor: undefined,
        runClaim: (claim) => record.runClaim(claim),
        diagnostics: (event) => record.observe(event)
    });
}

/** Counts each call a drain makes, but not a release or renewal of no rows, which reaches no store. */
function createCountingPort(port: ALWorkQueuePort, countCall: () => void): ALWorkQueuePort {
    return {
        ...port,
        claim: async (claimInput) => {
            countCall();
            return await port.claim(claimInput);
        },
        claimObserved: async (entries) => {
            countCall();
            return await port.claimObserved(entries);
        },
        finalizeExhausted: async (maxCount) => {
            countCall();
            return await port.finalizeExhausted(maxCount);
        },
        releaseAll: async (releases) => {
            if (releases.length > 0) {
                countCall();
            }
            await port.releaseAll(releases);
        },
        renewAll: async (leases) => {
            if (leases.length > 0) {
                countCall();
            }
            return await port.renewAll(leases);
        },
        readEntry: async (key) => {
            countCall();
            return await port.readEntry(key);
        }
    };
}
