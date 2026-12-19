import type { TownMatchState } from './town-match.ts';

export interface TownMatchReloadSafePointInput {
    /** The room's committed match; none before its first checkpoint. */
    readonly match: TownMatchState | undefined;
    /** A lobby with no checkpoint pending or to recover, no intent unsent and, for a director, its simulation current. */
    readonly settledLobby: boolean;
    readonly isDirector: boolean;
    /** The room's guest round clock still names this match, or a write of it is in flight. */
    readonly roundClockOpen: boolean;
}

/**
 * A page may reload in a settled lobby, or once its round ended, finished or interrupted; a director first closes the
 * guest round clock it owns (D1116 Q6). A page in a countdown or a round would drop its player out of it.
 */
export function isTownMatchReloadSafePoint(input: TownMatchReloadSafePointInput): boolean {
    const { match } = input;
    if (match?.phase === 'finished' || match?.phase === 'interrupted') {
        return !input.isDirector || !input.roundClockOpen;
    }
    return match?.phase === 'lobby' && input.settledLobby;
}
