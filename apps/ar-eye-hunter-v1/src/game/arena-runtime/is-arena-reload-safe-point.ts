import type { ArenaConnection } from './arena-connection-contracts.ts';

export interface ArenaReloadSafePointInput {
    readonly arena: Pick<ArenaConnection, 'arenaSnapshot'>;
    /** The page shows its last match's result or cancellation, which its player has not left. */
    readonly showsOutcome: boolean;
}

/**
 * A page may reload while no match is active, since a reload drops its player out of a live match (D1116 Q6), the
 * room's director included (D1116 Q7): between matches it still holds the room's completed match, the room has no
 * running director until the reloaded page appoints itself again, and whether it should reload there is an open
 * question (2026-12-19). A match's outcome stays on screen until its player leaves it (D1116 Q8).
 */
export function isArenaReloadSafePoint(input: ArenaReloadSafePointInput): boolean {
    return input.arena.arenaSnapshot?.match?.status !== 'active' && !input.showsOutcome;
}
