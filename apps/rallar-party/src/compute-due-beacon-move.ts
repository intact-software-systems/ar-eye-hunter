import { beaconHeatCount } from '../beacon-course.ts';
import type { BeaconRaceMove, BeaconRaceReplay } from './replay-beacon-race.ts';

export interface DueBeaconMove {
    readonly move: BeaconRaceMove;
    /** From when this page sends it, by the server's clock. */
    readonly sendsAt: number;
}

/** Six pages that send at the same instant would mostly get in each other's way, so each seat has its own turn. */
const scoreTurnMs = 150;
const lastNextTurnMs = 1_000;

/**
 * The move that the page of this seat sends by itself, or null while the race needs none. It stays due until the race
 * shows it or no longer needs it. The last heat needs no player to go on, so its end is sent when a score stays away.
 */
export function computeDueBeaconMove(
    { heat, isOver }: BeaconRaceReplay,
    seat: number,
    count: number
): DueBeaconMove | null {
    if (isOver) {
        return null;
    }
    if (heat.missingSeats.includes(seat)) {
        return { move: { kind: 'score', heat: heat.heat, count }, sendsAt: heat.closes + seat * scoreTurnMs };
    }
    return heat.heat === beaconHeatCount
        ? { move: { kind: 'next', heat: heat.heat }, sendsAt: heat.endsFrom + seat * lastNextTurnMs }
        : null;
}
