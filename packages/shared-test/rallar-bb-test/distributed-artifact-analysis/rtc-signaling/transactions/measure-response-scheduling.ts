import type { RtcStatement } from './rtc-statement.ts';
import type { BackendSample, RtcTransaction } from './rtc-transaction.ts';

export interface ResponseScheduling {
    readonly statements: number;
    readonly matches: readonly ResponseBounds[];
}

interface ResponseBounds {
    readonly operation: RtcStatement['operation'];
    readonly releaseAtEpochMs: number;
    readonly sentAtEpochMs: number;
    readonly firstByteAtEpochMs: number;
    readonly serverActiveMs: number;
    readonly beforeServerMinMs: number;
    readonly beforeServerMaxMs: number;
    readonly afterIdleMinMs: number;
    readonly afterIdleMaxMs: number;
}

// Local fleet only. Server timestamps share one clock. Each sampling round trip
// bounds its offset to the host clock, assuming neither clock steps during a lease.
export function measureResponseScheduling(
    group: readonly RtcTransaction[],
    byPid: ReadonlyMap<number, readonly BackendSample[]>
): ResponseScheduling {
    let statements = 0;
    const matches: ResponseBounds[] = [];
    for (const row of group) {
        if (!row.statements) {
            continue;
        }
        statements += row.statements.length;
        if (row.backendPid === null) {
            continue;
        }
        const samples = byPid.get(row.backendPid);
        if (!samples) {
            continue;
        }
        for (const statement of row.statements) {
            if (
                row.statements.some((other) =>
                    other !== statement && other.sentMs < statement.completeMs && statement.sentMs < other.completeMs
                )
            ) {
                continue;
            }
            const match = boundResponse(row, statement, samples);
            if (match) {
                matches.push(match);
            }
        }
    }
    return { statements, matches };
}

function boundResponse(
    row: RtcTransaction,
    statement: RtcStatement,
    samples: readonly BackendSample[]
): ResponseBounds | undefined {
    const start = row.atEpochMs - row.heldMs;
    const sentAtEpochMs = start + statement.sentMs;
    const firstByteAtEpochMs = start + statement.firstByteMs;
    let best: ResponseBounds | undefined;
    let matchedStart: number | undefined;
    for (const { idle } of samples) {
        if (!idle) {
            continue;
        }
        // A local send can reach PostgreSQL within the same millisecond. Its start must
        // be plausible and its idle transition strictly inside this non-overlapping wait.
        const beforeServerMinMs = Math.max(0, idle.earliestStart - (sentAtEpochMs + 1));
        const afterIdleMinMs = firstByteAtEpochMs - idle.latestEnd;
        if (idle.latestStart < sentAtEpochMs || idle.earliestEnd <= sentAtEpochMs + 1 || afterIdleMinMs <= 0) {
            continue;
        }
        if (matchedStart !== undefined && matchedStart !== idle.queryStart) {
            return;
        }
        matchedStart = idle.queryStart;
        if (best && best.afterIdleMinMs >= afterIdleMinMs) {
            continue;
        }
        best = {
            operation: statement.operation,
            releaseAtEpochMs: row.atEpochMs,
            sentAtEpochMs,
            firstByteAtEpochMs,
            serverActiveMs: idle.serverActiveMs,
            beforeServerMinMs,
            beforeServerMaxMs: idle.latestStart - sentAtEpochMs,
            afterIdleMinMs,
            afterIdleMaxMs: firstByteAtEpochMs + 1 - idle.earliestEnd
        };
    }
    return best;
}
