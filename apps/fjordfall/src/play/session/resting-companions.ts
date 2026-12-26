import type { WorldObject } from '../../world/fjord-world.ts';
import type { PlayObject } from '../play-object.ts';
import { createPlayObjects } from './create-play-objects.ts';
import type { SimulationState } from './simulation-state.ts';

export function available(original: PlayObject | undefined, occupied: ReadonlySet<PlayObject>): original is PlayObject {
    return !!original && !original.broken && !original.heldBy && !original.carrier && !occupied.has(original);
}

export function replaceBody(session: SimulationState, previous: PlayObject, next: PlayObject) {
    session.objects[session.objects.indexOf(previous)] = next;
    session.byId.set(next.item.id, next);
}

export function continueOuting(previous: PlayObject, body: PlayObject) {
    // Keep the new collision footprint when the drawing changes size to fit a cabin.
    const { x, z } = previous.box;
    body.box = { ...body.box, x, z };
    body.floor = previous.floor;
    body.routine = previous.routine;
    body.groundMetres = previous.groundMetres;
}

export function setResting(session: SimulationState, resting: readonly WorldObject[]) {
    const { restingOriginals, byId } = session;
    const pending = new Map(resting.map((item) => [item.id, item]));
    const resized = new Map<string, PlayObject>();
    for (const [body, original] of restingOriginals) {
        // Rebuilding the roster must not send an unrelated friend home mid-walk.
        const next = pending.get(body.item.id);
        if (next && next.scale === body.item.scale) {
            pending.delete(next.id);
            continue;
        }
        if (next) {
            resized.set(next.id, body);
        }
        replaceBody(session, body, original);
        restingOriginals.delete(body);
    }
    if (!pending.size) {
        return;
    }
    const occupied = session.space().occupied;
    for (const body of createPlayObjects({ ...session.world, objects: [...pending.values()] })) {
        const original = byId.get(body.item.id);
        if (!available(original, occupied)) {
            continue;
        }
        const previous = resized.get(body.item.id);
        if (previous) {
            continueOuting(previous, body);
        }
        restingOriginals.set(body, original);
        replaceBody(session, original, body);
    }
}
