import type { WorldObject } from '../../world/fjord-world.ts';
import { Participant } from '../participant.ts';
import type { PlayObject } from '../play-object.ts';
import type { SoloPlay } from '../solo-play.ts';
import {
    adventureMovement,
    arrivingCompanion,
    companionModel,
    followingCompanion,
    restingCompanion
} from '../travelling-companion.ts';
import { createPlayObjects } from './create-play-objects.ts';
import { moveCompanion } from './move-companion.ts';
import type { SimulationState } from './simulation-state.ts';

export function setCompanion(
    session: SimulationState,
    { home, travelling, here, entry = 'arrival', movement = 'Ground', resting = [] }: SoloPlay.SetCompanionInput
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
            setResting(session, resting);
            return body.item;
        }
        if (original) {
            replaceBody(session, body, original);
        }
        else if (!session.adventure) {
            session.objects = session.objects.filter((other) => other !== body);
            session.byId.delete(body.item.id);
        }
        session.companion = undefined;
    }
    if (!session.adventure) {
        setResting(session, resting);
    }
    if (!home || (!here && !travelling)) {
        return;
    }
    const original = here ? session.byId.get(home.id) : undefined;
    if (here && !available(original, session.space().occupied)) {
        return;
    }
    if (session.adventure) {
        movement = adventureMovement(session.adventure, movement);
    }
    const model = !travelling
        ? restingCompanion(home)
        : entry === 'meeting'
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
    const item = travelling ? followingCompanion(model, movement) : model;
    const [body] = createPlayObjects({ ...session.world, objects: [item] });
    session.companion = { body, source: home, original, travelling, movement, waiting: false };
    placeCompanion(session, session.companion, entry);
    return item;
}

function available(original: PlayObject | undefined, occupied: ReadonlySet<PlayObject>): original is PlayObject {
    return !!original && !original.broken && !original.heldBy && !original.carrier && !occupied.has(original);
}

function replaceBody(session: SimulationState, previous: PlayObject, next: PlayObject) {
    session.objects[session.objects.indexOf(previous)] = next;
    session.byId.set(next.item.id, next);
}

function setResting(session: SimulationState, resting: readonly WorldObject[]) {
    const { restingOriginals, byId } = session;
    for (const [body, original] of restingOriginals) {
        replaceBody(session, body, original);
    }
    restingOriginals.clear();
    if (!resting.length) {
        return;
    }
    const occupied = session.space().occupied;
    for (const body of createPlayObjects({ ...session.world, objects: resting })) {
        const original = byId.get(body.item.id);
        if (!available(original, occupied)) {
            continue;
        }
        restingOriginals.set(body, original);
        replaceBody(session, original, body);
    }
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
        replaceBody(session, original, body);
    }
    else {
        session.objects.push(body);
        session.byId.set(body.item.id, body);
    }
    if (entry === 'arrival' && travelling && movement !== 'Ground') {
        const player = session.players.get('solo') ?? new Participant('solo', session.soloStart());
        moveCompanion(session, player, { arrival: true });
    }
}
