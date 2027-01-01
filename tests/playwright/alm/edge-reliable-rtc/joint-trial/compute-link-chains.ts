import type { EdgeTrialParticipant } from '../run/run-edge-trial.ts';

/** While it lasts, the page `from` could send to the page `to`. */
interface LinkSpan {
    readonly from: string;
    readonly to: string;
    readonly openAtMs: number;
    readonly closedAtMs: number;
}

export interface MessageLife {
    readonly senderId: string;
    readonly sentAtMs: number;
    readonly endsAtMs: number;
}

/**
 * The links of a room by what each page noted every 50 ms: to whom it has an open data channel, which is all it needs to
 * send. A link whose other end is gone counts until that end left, also where the page noticed it later. Undefined when
 * a page did not observe its links.
 */
export function toLinkSpans(participants: readonly EdgeTrialParticipant[]): readonly LinkSpan[] | undefined {
    if (participants.some(({ linkObservation }) => linkObservation === undefined)) {
        return undefined;
    }
    const leftAtMs = new Map(participants.map((page) => [page.sessionId, page.leftAtMs ?? Infinity]));
    return participants.flatMap(({ sessionId, linkObservation }) => {
        const { roomViews } = linkObservation!;
        return roomViews.flatMap(({ atMs, readyPeerIds }, index) => {
            const untilMs = Math.min(roomViews[index + 1]?.atMs ?? Infinity, leftAtMs.get(sessionId)!);
            return readyPeerIds.map((to) => ({
                from: sessionId,
                to,
                openAtMs: atMs,
                closedAtMs: Math.min(untilMs, leftAtMs.get(to) ?? Infinity)
            }));
        });
    });
}

/**
 * Whom a chain of open links led to while the message lived. The links of a chain are open at the same moment or one
 * after the other in the order of the way, since a page may keep a message until its next link opens. What a hop takes,
 * and whether the layout would have used the link, is left out: who is not in the result could not be reached at all.
 */
export function computeReachableSessionIds(
    spans: readonly LinkSpan[],
    { senderId, sentAtMs, endsAtMs }: MessageLife
): ReadonlySet<string> {
    const alive = spans.filter(({ openAtMs, closedAtMs }) => openAtMs <= endsAtMs && closedAtMs > sentAtMs);
    const earliestAtMs = new Map([[senderId, sentAtMs]]);
    for (let hasChanged = true; hasChanged;) {
        hasChanged = false;
        for (const { from, to, openAtMs, closedAtMs } of alive) {
            const atMs = Math.max(earliestAtMs.get(from) ?? Infinity, openAtMs);
            if (atMs < closedAtMs && atMs <= endsAtMs && atMs < (earliestAtMs.get(to) ?? Infinity)) {
                earliestAtMs.set(to, atMs);
                hasChanged = true;
            }
        }
    }
    return new Set(earliestAtMs.keys());
}
