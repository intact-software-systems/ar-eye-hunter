export interface TownMatchReloadSafePointInput {
    /**
     * The room's committed match is a lobby with no checkpoint pending or to recover, no intent unsent and, for a
     * director, its simulation current.
     */
    readonly settledLobby: boolean;
    readonly isDirector: boolean;
    /** The room's guest round clock still names its match, or a write of it is in flight. */
    readonly roundClockOpen: boolean;
}

/**
 * A page may reload in a settled lobby, the one a rematch opens included, before its next round starts; a director
 * first closes the guest round clock it owns (D1116 Q6). A countdown or a round would drop its player out of it, and a
 * round's result stays on screen until its player leaves it (D1116 Q8).
 */
export function isTownMatchReloadSafePoint(input: TownMatchReloadSafePointInput): boolean {
    return input.settledLobby && !(input.isDirector && input.roundClockOpen);
}
