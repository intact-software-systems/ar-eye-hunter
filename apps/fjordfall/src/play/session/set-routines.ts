import { groundLevel } from '../../terrain/voxel-world.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import { CompanionRoutine, type RoutineStop } from '../companions/companion-routine.ts';
import type { PlayObject } from '../play-object.ts';
import type { SimulationState } from './simulation-state.ts';

export function setRoutines(
    session: SimulationState,
    places: ReadonlyMap<string, RoutineStop>,
    paused: ReadonlySet<string>
) {
    if (session.access || session.game || session.previewMode || session.previewId) {
        return;
    }
    function assign(body: PlayObject) {
        const { id, x, z } = body.item;
        const stopped = paused.has(id);
        if (body.routine) {
            body.routine.paused = stopped;
        }
        if (stopped) {
            return;
        }
        const place = places.get(id);
        const invalidPost = place?.post !== undefined &&
            (place.post === id || !session.world.objects.some((item) => item.id === place.post));
        if (!place || !Number.isFinite(place.x) || !Number.isFinite(place.z) || invalidPost) {
            body.routine = undefined;
            if (body.box.x !== x || body.box.z !== z) {
                body.box = { ...body.box, x, z };
                body.floor = session.terrain ? groundLevel(session.terrain, body.box) : 0;
            }
        }
        else if (
            body.routine?.place.x !== place.x || body.routine.place.z !== place.z ||
            body.routine.place.movement !== place.movement || body.routine.place.post !== place.post ||
            body.routine.place.personality !== place.personality
        ) {
            body.routine = new CompanionRoutine(body.item, place);
        }
    }
    for (const body of session.restingOriginals.keys()) {
        assign(body);
    }
    if (session.companion?.original && !session.companion.travelling) {
        assign(session.companion.body);
    }
}

export function decorateHome(session: SimulationState, home: GroundPoint | 'Precise' | undefined) {
    for (const body of session.objects) {
        if (body.routine) {
            body.routine.decoration = home;
        }
    }
}

export function pauseForGame(session: SimulationState, id: string) {
    const route = session.byId.get(id)?.routine;
    if (!route || route.place.post || route.paused) {
        return;
    }
    route.paused = true;
    return () => {
        route.paused = false;
    };
}
