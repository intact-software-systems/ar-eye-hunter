import {
    flightReach,
    flyAlongside,
    scoutAhead
} from '../companions/travelling-companion.ts';
import type { Participant } from '../participant.ts';
import { swimAlongside } from '../swimming/swim-alongside.ts';
import type { Steering } from '../swimming/swimmer-view.ts';
import type { SimulationState } from './simulation-state.ts';

export function moveCompanion(
    session: SimulationState,
    player: Participant,
    { steering, arrival }: { steering?: Steering; arrival: boolean; }
) {
    const companion = session.companion;
    if (!companion?.travelling || (!session.adventure && companion.movement === 'Ground')) {
        return;
    }
    const swimmer = steering && session.byId.get(steering.id);
    const rider = player.driver;
    const leader = swimmer
        ? { ...swimmer.box, yaw: swimmer.box.yaw + Math.PI / 2, y: swimmer.elevation + swimmer.bounds.y }
        : session.flight ?? {
            ...rider?.box ?? player.eyes,
            y: rider ? rider.deck + 1 : player.eyes.y,
            yaw: player.yaw
        };
    if (session.adventure && companion.movement !== 'Swim') {
        const target = session.companionTarget;
        scoutAhead({
            body: companion.body,
            leader: { ...leader, y: rider?.elevation ?? player.floor },
            target: target ? session.byId.get(target)?.box : undefined,
            movement: companion.movement,
            arrival
        });
    }
    else if (companion.movement === 'Fly') {
        const body = companion.body;
        // Keep the wings above the ridge until the player looks down or starts a ride.
        if (rider || swimmer || session.flight || player.pitch <= 0) {
            companion.skyGreeting = false;
        }
        const rise = companion.skyGreeting ? Math.min(.61, player.pitch * 1.7) : 0;
        const y = leader.y + flightReach(body) * Math.tan(rise);
        flyAlongside({ body, leader: { ...leader, y }, terrain: session.terrain, arrival });
    }
    else {
        companion.waiting = !swimAlongside({
            body: companion.body,
            space: session.space(),
            leader: session.adventure
                ? { ...leader, x: leader.x + 2.2 * Math.cos(leader.yaw), z: leader.z - 2.2 * Math.sin(leader.yaw) }
                : leader,
            waiting: arrival || companion.waiting,
            tick: arrival ? 0 : session.tick
        });
    }
}
