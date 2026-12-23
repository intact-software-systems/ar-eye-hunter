import { toRelicRoundTrackKey, type RelicPublicSnapshot } from '@relic-hunters/mod.ts';
import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import type { RallarGameDeadlineCountdown } from '@shared-web/game/match/rallar-game-deadline-countdown.ts';

/** The page's readers of the server time a lease or a round deadline is judged by. */
export type RelicServerClock = Pick<RallarFacade, 'deadlineAfter' | 'compareDeadline'>;

export interface RelicRoundClock {
    /** Null outside planning, and while the page has not known the server time in this round. */
    readonly remainingMs: number | null;
    /** Only a server time that is certainly at or after the deadline ends the round. */
    readonly isOver: boolean;
}

export function readRelicRoundClock(
    snapshot: RelicPublicSnapshot | undefined,
    countdown: Pick<RallarGameDeadlineCountdown, 'read'>
): RelicRoundClock {
    const deadlineEpochMs = readRelicRoundDeadline(snapshot);
    const reading = snapshot && deadlineEpochMs !== undefined
        ? countdown.read({ key: toRelicRoundKey(snapshot), epochMs: deadlineEpochMs })
        : undefined;
    return { remainingMs: reading?.remainingMs ?? null, isOver: reading?.isOver ?? false };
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
