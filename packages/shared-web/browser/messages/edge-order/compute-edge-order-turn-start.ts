/** Where a stream's turn ended: on the timeline its turns were decided for, and on the page's own clock. */
export interface EdgeOrderTurnEnd {
    readonly atMs: number;
    readonly atMonotonicMs: number;
}

export interface EdgeOrderTurnStartInput {
    /** The instant the sorter decided the turn for. */
    readonly decidedAtMs: number;
    /** The stream's turn before this one, if the stream still has one on record. */
    readonly previousTurn: EdgeOrderTurnEnd | undefined;
    /** When the turn was queued in its stream, on the page's own clock. */
    readonly queuedAtMonotonicMs: number;
    /** When the turn starts, on the page's own clock. */
    readonly startsAtMonotonicMs: number;
    /** The connect's clock when the turn was queued; absent once that clock is gone. */
    readonly queuedAtMs: number | undefined;
}

/**
 * The instant a stream's turn starts on the timeline its turns were decided for: where an on-time release would
 * have started it. That is the instant it was decided for, or where the turn before it ended if that is later, plus
 * the time the page took to start it once it was queued and its stream was free. Page work between two turns so
 * counts as a listener's own run does, and a release timer that runs late costs the turn nothing.
 *
 * The turn before is placed no later than the connect's clock read at the queueing, carried on the page's clock to
 * the instant the turn was ready. Without a clock step that changes nothing; after a step back while the stream was
 * idle, a turn decided by the stepped clock is not judged on the old one. A step back once the turn is queued is not
 * read, so it moves no turn earlier.
 */
export function computeEdgeOrderTurnStart(input: EdgeOrderTurnStartInput): number {
    const { decidedAtMs, previousTurn, queuedAtMonotonicMs, startsAtMonotonicMs, queuedAtMs } = input;
    const readyAtMonotonicMs = Math.max(queuedAtMonotonicMs, previousTurn?.atMonotonicMs ?? queuedAtMonotonicMs);
    const waitedMs = startsAtMonotonicMs - readyAtMonotonicMs;
    if (previousTurn === undefined) {
        return decidedAtMs + waitedMs;
    }
    const readyAtMs = queuedAtMs === undefined
        ? previousTurn.atMs
        : queuedAtMs + readyAtMonotonicMs - queuedAtMonotonicMs;
    const previousEndMs = Math.min(previousTurn.atMs, readyAtMs);
    return Math.max(decidedAtMs, previousEndMs) + waitedMs;
}
