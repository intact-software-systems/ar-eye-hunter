import type { ArenaConnection } from './arena-connection-contracts.ts';

/**
 * A page may reload while no match is active, since a reload drops this player out of a live match, and while it is
 * not the room's director, which holds the arena's authoritative state (D1116 Q6).
 */
export function isArenaReloadSafePoint(arena: Pick<ArenaConnection, 'arenaSnapshot' | 'directorStatus'>): boolean {
    return arena.arenaSnapshot?.match?.status !== 'active' && !arena.directorStatus.isDirector;
}
