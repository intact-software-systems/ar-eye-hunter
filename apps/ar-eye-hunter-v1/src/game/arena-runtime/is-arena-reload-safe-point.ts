import type { ArenaConnection } from './arena-connection-contracts.ts';
import { resolveArenaConnectionEnd } from './arena-connection-end.ts';

export interface ArenaReloadSafePointInput {
    readonly arena: Pick<ArenaConnection, 'arenaSnapshot' | 'connectionState'>;
    /** The page shows its last match's result or cancellation, which its player has not left. */
    readonly showsOutcome: boolean;
}

/**
 * A page may reload while no match is active, since a reload drops its player out of a live match (D1116 Q6), the
 * room's director included (D1116 Q7). A match's outcome stays on screen until its player leaves it (D1116 Q8), so a
 * director holding the room's completed match reloads only at its player's "Play again", which hands the room to a
 * player holding that match first (`hand-over-arena-director.ts`, D1116 Q9, Q10). A tab whose
 * connection ended never reloads by itself: the reload would take the connection from the tab that has it now.
 */
export function isArenaReloadSafePoint(input: ArenaReloadSafePointInput): boolean {
    return input.arena.arenaSnapshot?.match?.status !== 'active' && !input.showsOutcome &&
        resolveArenaConnectionEnd(input.arena.connectionState) === undefined;
}
