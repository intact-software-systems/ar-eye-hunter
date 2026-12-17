import type { RtcStatement } from './rtc-statement.ts';
import type { BackendSample, RtcTransaction } from './rtc-transaction.ts';

export interface TransactionPhases {
    measured: number;
    incomplete: number;
    leadingMs: number;
    betweenMs: number;
    dispatchMs: number;
    inFlightMs: number;
    trailingMs: number;
    readonly operations: Partial<Record<RtcStatement['operation'], OperationTime>>;
    readonly idleSamples: Record<string, number>;
}

interface OperationTime {
    count: number;
    beforeQueueMs: number;
    responseMs: number;
    completionMs: number;
}

export interface TransactionTiming {
    readonly samples: Record<string, number>;
    readonly phases: TransactionPhases;
}

export function measureRtcTransactionPhases(
    group: readonly RtcTransaction[],
    byPid: ReadonlyMap<number, readonly BackendSample[]>
): TransactionTiming {
    const samples: Record<string, number> = {};
    const phases: TransactionPhases = {
        measured: 0,
        incomplete: 0,
        leadingMs: 0,
        betweenMs: 0,
        dispatchMs: 0,
        inFlightMs: 0,
        trailingMs: 0,
        operations: {},
        idleSamples: {}
    };
    for (const row of group) {
        const observations = row.backendPid === null ? [] : byPid.get(row.backendPid) ?? [];
        const idle = collectLeaseSamples(row, observations, samples);
        if (row.statements === null) {
            phases.incomplete++;
            continue;
        }
        phases.measured++;
        recordHold(phases, { statements: row.statements, heldMs: row.heldMs, idle });
    }
    return { samples, phases };
}

interface IdleWindow {
    readonly from: number;
    readonly to: number;
    phase: string | undefined;
}

function collectLeaseSamples(
    row: RtcTransaction,
    observations: readonly BackendSample[],
    samples: Record<string, number>
): IdleWindow[] {
    const start = row.atEpochMs - row.heldMs;
    const idle: IdleWindow[] = [];
    for (const { earliest, latest, reason } of observations) {
        // Allow for truncation of the API release timestamp before assigning to one lease.
        if (earliest < start + 1 || latest > row.atEpochMs) {
            continue;
        }
        samples[reason] = (samples[reason] ?? 0) + 1;
        if (reason === 'idle in transaction') {
            idle.push({ from: earliest - start - 1, to: latest - start, phase: undefined });
        }
    }
    return idle;
}

interface MeasuredHold {
    readonly statements: readonly RtcStatement[];
    readonly heldMs: number;
    readonly idle: readonly IdleWindow[];
}

// Individual operation timings may overlap. Split the lease at every boundary so each
// millisecond counts once, giving outstanding sends priority over queued statements.
function recordHold(phases: TransactionPhases, { statements, heldMs, idle }: MeasuredHold): void {
    const marks = [0, heldMs];
    let end = 0;
    const first = statements[0].queuedMs;
    for (const statement of statements) {
        const { operation, queuedMs, sentMs, firstByteMs, completeMs } = statement;
        marks.push(queuedMs, sentMs, completeMs);
        const timing = phases.operations[operation] ??= { count: 0, beforeQueueMs: 0, responseMs: 0, completionMs: 0 };
        timing.count++;
        timing.responseMs += firstByteMs - sentMs;
        timing.completionMs += completeMs - firstByteMs;
        if (queuedMs > first) {
            timing.beforeQueueMs += Math.max(0, queuedMs - end);
        }
        end = Math.max(end, completeMs);
    }
    marks.sort((a, b) => a - b);
    for (let i = 1; i < marks.length; i++) {
        const from = marks[i - 1], to = marks[i];
        if (to === from) {
            continue;
        }
        const phase = from < first ? 'leading' : from >= end
            ? 'trailing'
            : statements.some((s) => s.sentMs <= from && from < s.completeMs)
            ? 'inFlight'
            : statements.some((s) => s.queuedMs <= from && from < s.sentMs)
            ? 'dispatch'
            : 'between';
        phases[`${phase}Ms`] += to - from;
        for (const window of idle) {
            if (window.from < to && from < window.to) {
                window.phase = window.phase && window.phase !== phase ? 'ambiguous' : phase;
            }
        }
    }
    for (const window of idle) {
        const phase = window.phase ?? 'ambiguous';
        phases.idleSamples[phase] = (phases.idleSamples[phase] ?? 0) + 1;
    }
}
