import { beaconHeatCount } from '../beacon-course.ts';
import { computeSeatTurn } from './compute-seat-turn.ts';
import type { BeaconRaceMove, BeaconRaceReplay } from './replay-beacon-race.ts';
import type { DueMove } from './use-due-move.ts';

/** One page's end is enough, so each seat waits for those before it. */
const lastNextTurnMs = 1_000;

/**
 * The move that the page of this seat sends by itself, or null while the race needs none. It stays due until the race
 * shows it or no longer needs it. The last heat needs no player to go on, so its end is sent when a score stays away.
 */
export function computeDueBeaconMove(
    { heat, isOver }: BeaconRaceReplay,
    seat: number,
    count: number
): DueMove | null {
    if (isOver) {
        return null;
    }
    if (heat.missingSeats.includes(seat)) {
        return {
            move: { kind: 'score', heat: heat.heat, count } satisfies BeaconRaceMove,
            sendsAt: computeSeatTurn({ from: heat.closes, awaitedSeats: heat.missingSeats, seat }),
            landsAnywhere: false
        };
    }
    return heat.heat === beaconHeatCount
        ? {
            move: { kind: 'next', heat: heat.heat } satisfies BeaconRaceMove,
            sendsAt: heat.endsFrom + seat * lastNextTurnMs,
            landsAnywhere: false
        }
        : null;
}
