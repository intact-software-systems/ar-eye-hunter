import type { WorldObject } from '../../world/fjord-world.ts';
import { Participant } from '../participant.ts';
import type { SoloPlay } from '../solo-play.ts';
import { adventureMovement, arrivingCompanion, companionModel, followingCompanion } from '../travelling-companion.ts';
import { createPlayObjects } from './create-play-objects.ts';
import { moveCompanion } from './move-companion.ts';
import type { SimulationState } from './simulation-state.ts';

export function setCompanion(
    session: SimulationState,
    { home, travelling, here, entry = 'arrival', movement = 'Ground' }: SoloPlay.SetCompanionInput
): WorldObject | undefined {
    if (session.access || session.previewId || session.previewMode || (session.game && (!session.adventure || here))) {
        return;
    }
    if (session.companion) {
        const { body, original } = session.companion;
        if (
            here && original && session.companion.source === home && session.companion.travelling === travelling &&
            session.companion.movement === movement
        ) {
            return body.item;
        }
        if (original) {
            session.objects[session.objects.indexOf(body)] = original;
            session.byId.set(original.item.id, original);
        }
        else if (!session.adventure) {
            session.objects = session.objects.filter((other) => other !== body);
            session.byId.delete(body.item.id);
        }
        session.companion = undefined;
    }
    if (!home || (!here && !travelling)) {
        return;
    }
    const original = here ? session.byId.get(home.id) : undefined;
    if (
        here &&
        (!original || original.broken || original.heldBy || original.carrier || session.space().occupied.has(original))
    ) {
        return;
    }
    if (session.adventure) {
        movement = adventureMovement(session.adventure, movement);
    }
    const model = !travelling || entry === 'meeting'
        ? companionModel(home)
        : arrivingCompanion({
            world: session.world,
            source: home,
            here,
            player: {
                ...session.meetingPoint('solo') ?? session.resetPoint(),
                yaw: session.players.get('solo')?.yaw ?? 0
            },
            movement
        });
    if (!model) {
        return;
    }
    const { abilities, ...rest } = model;
    const item = travelling ? followingCompanion(model, movement) : rest;
    const [body] = createPlayObjects({ ...session.world, objects: [item] });
    session.companion = { body, source: home, original, travelling, movement, waiting: false };
    placeCompanion(session, session.companion, entry);
    return item;
}

function placeCompanion(
    session: SimulationState,
    { body, original, travelling, movement }: NonNullable<SimulationState['companion']>,
    entry: SoloPlay.SetCompanionInput['entry']
) {
    // Scouts appear only in solo poses. Collision, quest and rule lookups keep the course unchanged.
    if (session.adventure) {
        const player = session.players.get('solo');
        if (player) {
            moveCompanion(session, player, { arrival: true });
        }
        return;
    }
    if (original) {
        session.objects[session.objects.indexOf(original)] = body;
    }
    else {
        session.objects.push(body);
    }
    session.byId.set(body.item.id, body);
    if (entry === 'arrival' && travelling && movement !== 'Ground') {
        const player = session.players.get('solo') ?? new Participant('solo', session.soloStart());
        moveCompanion(session, player, { arrival: true });
    }
}
