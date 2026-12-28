import type { Participant } from '../../play/participant.ts';
import {
    computeDistance,
    overlapsHeight,
    touchesSolid
} from '../../play/physics/collision.ts';
import { computePlaySpace } from '../../play/physics/play-space.ts';
import { resolveSpawn } from '../../play/physics/walking-position.ts';
import type { PlayObject } from '../../play/play-object.ts';
import { overlaps } from '../../world/geometry/footprint.ts';
import type { GameDefinition } from '../game-definition.ts';
import type { GameSession } from './game-session.ts';
import type { ObjectiveProgress, Run } from './objective-progress.ts';

function touchesObjective(player: Participant, target: PlayObject) {
    const body = player.driver?.box ?? player.pedestrian;
    if (target.item.solid) {
        return touchesSolid(body, target.box, !!player.driver);
    }
    return player.driver ? overlaps(body, target.box) : computeDistance(body, target.box) <= 0.21;
}

export function objectiveContacts(
    { tick, players, objects, space }: GameSession.Tick,
    { player, run, definition, progress }: {
        player: Participant;
        run: Run;
        definition: GameDefinition;
        progress: ObjectiveProgress;
    }
) {
    let won = false;
    const feet = player.driver?.elevation ?? player.floor + player.altitude;
    for (const objective of definition.objectives) {
        const target = objects.get(objective.object);
        if (!target || target.broken || !overlapsHeight(target, feet, player.driver?.bounds.height ?? 1.8)) {
            continue;
        }
        if (!touchesObjective(player, target)) {
            continue;
        }
        if (objective.kind === 'Hazard') {
            // Earlier respawns in this tick have already occupied their landing spots.
            const others = players.filter((other) => other !== player);
            const landing = resolveSpawn({
                ...computePlaySpace(space.objects, others),
                terrain: space.terrain,
                diving: space.diving
            }, run.spawn);
            player.leaveSeat(landing);
            break;
        }
        if (progress.contact({ player, goal: objective, target, space, tick }, run)) {
            won = true;
        }
    }
    return won;
}
