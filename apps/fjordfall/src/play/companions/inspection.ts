import { groundLevel, terrainCell } from '../../terrain/voxel-world.ts';
import type { CompanionPersonality } from '../../world/companion-choice.ts';
import { onGround, type Footprint } from '../../world/geometry/footprint.ts';
import type { PlaySpace } from '../physics/play-space.ts';
import { canAdvance } from '../physics/travel-clearance.ts';
import type { PlayObject } from '../play-object.ts';

interface Viewing {
    readonly personality: CompanionPersonality;
    readonly tick: number;
}
export interface Inspection {
    readonly target: PlayObject;
    readonly start: number;
    readonly stop: Footprint;
    readonly origin: Footprint;
    readonly home?: Footprint;
    readonly greeting?: boolean;
    readonly detour?: boolean;
}
function radius(box: Footprint) {
    return Math.hypot(box.width, box.depth) / 2;
}
export function beginInspection(actor: PlayObject, toy: PlayObject, view: Viewing): Inspection | undefined {
    if (view.personality === 'Shy' || actor === toy || actor.heldBy || actor.carrier || toy.broken) {
        return;
    }
    const { box } = actor;
    const dx = toy.box.x - box.x, dz = toy.box.z - box.z;
    const distance = Math.hypot(dx, dz);
    const clearance = radius(box) + radius(toy.box) * 2 + (view.personality === 'Brave' ? .45 : .85);
    if (distance <= clearance || distance > 6) {
        return;
    }
    const amount = Math.min(1.45, distance - clearance) / distance;
    return {
        target: toy,
        start: view.tick,
        origin: toy.box,
        stop: { ...box, x: box.x + amount * dx, z: box.z + amount * dz }
    };
}

function clear(point: Footprint, actor: PlayObject, space: PlaySpace) {
    if (
        space.terrain &&
        terrainCell(space.terrain, { x: Math.floor(point.x), z: Math.floor(point.z), y: actor.floor - 1 }) === 'Water'
    ) {
        return false;
    }
    if (!space.terrain && !onGround(point)) {
        return false;
    }
    for (const other of space.objects) {
        const distance = Math.hypot(other.box.x - point.x, other.box.z - point.z);
        if (distance < radius(point) + radius(other.box) + .12) {
            return false;
        }
        if (other.item.rules.some((rule) => rule.trigger === 'Proximity' && distance <= rule.radius)) {
            return false;
        }
    }
    return canAdvance(point, actor, space);
}

export function inspectStep(actor: PlayObject, space: PlaySpace, tick: number) {
    const visit = actor.inspection;
    if (!visit) {
        return;
    }
    const { target, origin, start, home } = visit;
    const moved = target.broken || (!visit.greeting && (origin.x !== target.box.x || origin.z !== target.box.z));
    const age = tick - start;
    if (
        actor.heldBy || actor.carrier || (moved && !home) ||
        age > 150
    ) {
        actor.inspection = undefined;
        return;
    }
    const stop = home && (age > 96 || moved) ? home : visit.stop;
    if (age < (home ? 48 : 22)) {
        return;
    }
    const area = { ...space, floor: actor.floor, objects: space.objects.filter((other) => other !== actor) };
    if (clearWalk(actor, stop, area)) {
        return stop;
    }
    // One short approach from either side. Never redirect greetings or a walk home.
    if (home || visit.greeting || visit.detour || target.item.rules.some((rule) => rule.trigger === 'Proximity')) {
        actor.inspection = undefined;
        return;
    }
    const dx = stop.x - actor.box.x, dz = stop.z - actor.box.z;
    for (const side of [-.86, .86]) {
        const alternate = { ...stop, x: actor.box.x + dx * .5 - dz * side, z: actor.box.z + dz * .5 + dx * side };
        if (clearWalk(actor, alternate, area)) {
            actor.inspection = { ...visit, stop: alternate, detour: true };
            return alternate;
        }
    }
    actor.inspection = undefined;
}

function clearWalk(actor: PlayObject, stop: Footprint, area: PlaySpace) {
    const { x, z } = actor.box;
    const count = Math.ceil(Math.hypot(stop.x - x, stop.z - z) / .09);
    for (let i = 1; i <= count; i++) {
        const point = { ...stop, x: x + (stop.x - x) * i / count, z: z + (stop.z - z) * i / count };
        if (!clear(point, actor, area)) {
            return false;
        }
    }
    return true;
}

export function greetingStep(actor: PlayObject, peer: PlayObject, view: Viewing) {
    const { box } = actor;
    const dx = peer.box.x - box.x, dz = peer.box.z - box.z;
    const distance = Math.hypot(dx, dz);
    if (distance < .1 || actor.routine) {
        return;
    }
    const amount = view.personality === 'Shy'
        ? -.35
        : Math.min(.62, (distance - radius(box) - radius(peer.box) - .85) / 2);
    if (amount === 0 || (amount < 0 && view.personality !== 'Shy')) {
        return;
    }
    return {
        target: peer,
        origin: peer.box,
        start: view.tick,
        greeting: true,
        stop: { ...box, x: box.x + amount * dx / distance, z: box.z + amount * dz / distance }
    };
}

// Keep the starting pad reserved until touchdown. Recheck the entire short hop
// so a new wall, trigger or another arriving visitor can cancel it safely.
interface Ride {
    readonly actor: PlayObject;
    readonly flyer: PlayObject;
}
export function clearHop({ actor, flyer }: Ride, stop: Footprint, space: PlaySpace) {
    const area = {
        ...space,
        floor: actor.floor,
        objects: space.objects.filter((other) => other !== actor && other !== flyer)
    };
    const { x, z } = actor.box;
    for (let i = 1; i <= 16; i++) {
        const point = { ...stop, x: x + (stop.x - x) * i / 16, z: z + (stop.z - z) * i / 16 };
        if (
            !clear(point, actor, area) ||
            (space.terrain && groundLevel(space.terrain, point) !== actor.floor)
        ) {
            return false;
        }
    }
    return true;
}
