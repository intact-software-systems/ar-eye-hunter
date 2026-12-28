import { TurnFollower } from '../../parts/follow-turns.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import {
    adventureMovement,
    arrivingCompanion,
    companionModel,
    followingCompanion,
    restingCompanion
} from '../companions/travelling-companion.ts';
import { Participant } from '../participant.ts';
import type { SoloPlay } from '../solo-play.ts';
import { createPlayObjects } from './create-play-objects.ts';
import { moveCompanion } from './move-companion.ts';
import {
    available,
    continueOuting,
    replaceBody,
    setResting
} from './resting-companions.ts';
import type { SimulationState } from './simulation-state.ts';

export function setCompanion(
    session: SimulationState,
    choice: SoloPlay.SetCompanionInput
): WorldObject | undefined {
    const { home, travelling, here, entry = 'arrival', withoutWings, resting = [] } = choice;
    let { movement = 'Ground' } = choice;
    if (session.access || session.previewId || session.previewMode || (session.game && (!session.adventure || here))) {
        return;
    }
    const current = retainCompanion(session, { ...choice, movement, resting });
    if (current) {
        return current;
    }
    // Capture the resting body before the roster restores its original drawing.
    const previous = home && here && !travelling ? session.byId.get(home.id) : undefined;
    const promoted = previous && session.restingOriginals.has(previous) ? previous : undefined;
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
    const model = arrivalModel(session, home, { travelling, here, entry, movement });
    if (!model) {
        return;
    }
    const item = travelling ? followingCompanion(model, movement, withoutWings) : model;
    const [body] = createPlayObjects({ ...session.world, objects: [item] });
    if (promoted) {
        continueOuting(promoted, body);
    }
    session.companion = {
        body,
        source: home,
        original,
        travelling,
        movement,
        waiting: false,
        skyGreeting: entry === 'meeting' && movement === 'Fly'
    };
    placeCompanion(session, session.companion, entry);
    // Start from the arrival heading. Entering a new world is not a turn.
    if (travelling && (movement === 'Fly' || movement === 'Swim' && item.swimDesign?.fin)) {
        body.turn = new TurnFollower(body.box.yaw);
    }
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

function retainCompanion(
    session: SimulationState,
    { home, travelling, here, movement, withoutWings, resting }:
        & SoloPlay.SetCompanionInput
        & Required<Pick<SoloPlay.SetCompanionInput, 'resting' | 'movement'>>
) {
    if (session.companion) {
        const { body, original } = session.companion;
        if (
            here && original && session.companion.source === home && session.companion.travelling === travelling &&
            session.companion.movement === movement &&
            (movement !== 'Fly' || !travelling || !!body.item.travelDesign?.wings === !withoutWings)
        ) {
            setResting(session, resting);
            return body.item;
        }
        if (original && !session.companion.travelling) {
            // Let the resting roster keep this walk if the player selects another friend.
            session.restingOriginals.set(body, original);
        }
        else if (original) {
            replaceBody(session, body, original);
        }
        else if (!session.adventure) {
            session.objects = session.objects.filter((other) => other !== body);
            session.byId.delete(body.item.id);
        }
        session.companion = undefined;
    }
}

function arrivalModel(
    session: SimulationState,
    home: WorldObject,
    { travelling, here, entry, movement }: Required<
        Pick<SoloPlay.SetCompanionInput, 'travelling' | 'here' | 'entry' | 'movement'>
    >
) {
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
    return model;
}
