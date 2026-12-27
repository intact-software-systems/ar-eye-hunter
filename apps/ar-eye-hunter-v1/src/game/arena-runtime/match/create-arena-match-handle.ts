import type { ArenaRallarGameMatchHandle } from '../../rallar-game-match-adapter.ts';
import { ArenaCombatTick } from './arena-combat-tick.ts';

/** The room's match with the tick of its director's shots and judged hits. */
export interface ArenaMatchHandle extends ArenaRallarGameMatchHandle {
    readonly combatTick: ArenaCombatTick;
}

/**
 * Every other event, and `stop`, sends the open tick first: the room's other pages take the director's events in the
 * order it accepted them, and a stopped match sends nothing any more.
 */
export function createArenaMatchHandle(
    match: ArenaRallarGameMatchHandle,
    input: ArenaCombatTick.Input
): ArenaMatchHandle {
    const combatTick = new ArenaCombatTick(input);
    return {
        ...match,
        combatTick,
        publishEvent: (event, options) => {
            combatTick.publishOpen();
            return match.publishEvent(event, options);
        },
        stop: () => {
            combatTick.publishOpen();
            match.stop();
        }
    };
}
