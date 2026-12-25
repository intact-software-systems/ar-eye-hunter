import type { ArenaConnection } from '../game/arena-runtime/arena-connection-contracts.ts';
import { toMatchLabel } from './to-arena-labels.ts';
import { toMatchStartRefusalLabel } from './to-match-start-refusal-label.ts';

/** Whether the host's start buttons are on: this page is connected and directs a casual arena without a match. */
export function canStartArenaMatch(arena: ArenaConnection): boolean {
    return arena.connectionState === 'connected' && arena.tournament.mode === 'casual' && !arena.spectating &&
        arena.directorStatus.isDirector && arena.directorStatus.isFresh &&
        arena.arenaSnapshot?.match === undefined && arena.matchStart.status !== 'starting';
}

export function toArenaMatchLabel(arena: ArenaConnection, remainingMs: number): string {
    const match = arena.arenaSnapshot?.match;
    return !match && arena.matchStart.status === 'starting'
        ? 'Starting…'
        : toMatchLabel(match, remainingMs, arena.tournament.mode === 'tournament');
}

/** Why the host's last start was refused, until the arena has a match or the host starts again. */
export function toArenaMatchStartRefusal(arena: ArenaConnection): string | undefined {
    return !arena.arenaSnapshot?.match && arena.matchStart.status === 'refused'
        ? toMatchStartRefusalLabel(arena.matchStart.refusal, canStartArenaMatch(arena))
        : undefined;
}
