import { RELIC_LATE_PLAN_MS, toRelicRoundTrackKey, type RelicPublicSnapshot } from '@relic-hunters/mod.ts';
import type { RallarFacade } from '@shared-web/browser/rallar.ts';

/** The page's readers of the server time a lease or a round deadline is judged by. */
export type RelicServerClock = Pick<RallarFacade, 'deadlineAfter' | 'compareDeadline'>;

export interface RelicRoundClock {
    /** Null outside planning and while the page holds no server time. Never too long: counted to the latest possible time. */
    readonly remainingMs: number | null;
    /** Only a server time that is certainly at or after the deadline ends the round. */
    readonly isOver: boolean;
    /** The server certainly ends the round without the plans it still lacks when a hunter asks. */
    readonly isClosed: boolean;
}

/** The one reading of the round's time, for its countdown, automatic plan, Resolve button and repair. */
export function readRelicRoundClock(
    snapshot: RelicPublicSnapshot | undefined,
    serverClock: RelicServerClock
): RelicRoundClock {
    const deadlineEpochMs = readRelicRoundDeadline(snapshot);
    const latestEpochMs = serverClock.deadlineAfter(0);
    if (deadlineEpochMs === undefined || latestEpochMs === undefined) {
        return { remainingMs: null, isOver: false, isClosed: false };
    }
    return {
        remainingMs: deadlineEpochMs - latestEpochMs,
        isOver: serverClock.compareDeadline(deadlineEpochMs) === 'at-or-after',
        isClosed: serverClock.compareDeadline(deadlineEpochMs + RELIC_LATE_PLAN_MS) === 'at-or-after'
    };
}

/** One round of one game. */
export function toRelicRoundKey(
    snapshot: Pick<RelicPublicSnapshot, 'gameId' | 'createdAtEpochMs' | 'round'>
): string {
    return `${toRelicRoundTrackKey(snapshot)}:${snapshot.round}`;
}

/** The server time the planned round ends at. */
export function readRelicRoundDeadline(snapshot: RelicPublicSnapshot | undefined): number | undefined {
    return snapshot?.phase === 'planning' && snapshot.roundStartedAtEpochMs
        ? snapshot.roundStartedAtEpochMs + snapshot.roundTimeLimitMs
        : undefined;
}
