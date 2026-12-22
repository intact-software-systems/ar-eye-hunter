import type { RelicPublicSnapshot } from '@relic-hunters/mod.ts';
import type { RallarFacade } from '@shared-web/browser/rallar.ts';

/** The page's readers of the server time a lease or a round deadline is judged by. */
export type RelicServerClock = Pick<RallarFacade, 'deadlineAfter' | 'compareDeadline'>;

export interface RelicRoundClock {
    /** Null outside planning, and while the page holds no server time to count by. */
    readonly remainingMs: number | null;
    /** Only a server time that is certainly at or after the deadline ends the round. */
    readonly isOver: boolean;
}

export function readRelicRoundClock(
    snapshot: RelicPublicSnapshot | undefined,
    serverClock: RelicServerClock
): RelicRoundClock {
    const deadlineEpochMs = readRelicRoundDeadline(snapshot);
    const serverEpochMs = serverClock.deadlineAfter(0);
    return deadlineEpochMs === undefined || serverEpochMs === undefined
        ? { remainingMs: null, isOver: false }
        : {
            remainingMs: deadlineEpochMs - serverEpochMs,
            isOver: serverClock.compareDeadline(deadlineEpochMs) === 'at-or-after'
        };
}

/** The server time the planned round ends at. */
export function readRelicRoundDeadline(snapshot: RelicPublicSnapshot | undefined): number | undefined {
    return snapshot?.phase === 'planning' && snapshot.roundStartedAtEpochMs
        ? snapshot.roundStartedAtEpochMs + snapshot.roundTimeLimitMs
        : undefined;
}
