import { supportAt } from '../../terrain/voxel-world.ts';
import { overlaps, type Footprint } from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';
import { collisionStride, intersects, overlapsHeight, touchesSolid } from './collision.ts';
import type { PlaySpace } from './play-space.ts';
import { canAdvance } from './travel-clearance.ts';

export interface Travel {
    readonly from: Footprint;
    readonly to: Footprint;
    readonly driver: PlayObject | undefined;
    readonly space: PlaySpace;
}
export interface TravelResult {
    readonly box: Footprint;
    readonly contacts: Set<PlayObject>;
    readonly stopped: boolean;
}

export function availableCargo(body: PlayObject, space: PlaySpace) {
    return body.item.solid && !body.broken && !body.open && !body.heldBy && !body.carrier &&
        !space.occupied.has(body) && !body.item.swim && !space.factory?.holds(body) &&
        !space.objects.some((other) => other.carrier === body);
}

// Every member moves by the same small translation. Commit only if the entire chain clears.
function pushCargo({ from, to, driver, space }: Travel) {
    if (
        !driver || driver.load || !space.inventions || !driver.item.solid || driver.open || driver.broken ||
        driver.heldBy ||
        driver.carrier
    ) {
        return false;
    }
    const dx = to.x - from.x, dz = to.z - from.z;
    if (!dx && !dz) {
        return false;
    }
    const chain = new Map<PlayObject, Footprint>([[driver, to]]);
    for (const [source, box] of chain) {
        for (const other of space.objects) {
            if (
                !chain.has(other) && other.item.cargo === 'Push' &&
                overlapsHeight(other, source.bottom, source.bounds.height) && overlaps(box, other.box) &&
                availableCargo(other, space)
            ) {
                chain.set(other, { ...other.box, x: other.box.x + dx, z: other.box.z + dz });
            }
        }
    }
    if (chain.size === 1) {
        return false;
    }
    const obstacles = space.objects.filter((other) => !chain.has(other));
    for (const [body, box] of chain) {
        if (!canAdvance(box, body, { ...space, objects: obstacles, floor: body.floor })) {
            return false;
        }
        if (body !== driver && overlaps(to, box) && overlapsHeight(body, driver.bottom, driver.bounds.height)) {
            return false;
        }
        if (space.terrain && supportAt({ world: space.terrain, point: box, feet: body.floor }) !== body.floor) {
            return false;
        }
    }
    for (const [body, box] of chain) {
        if (body !== driver) {
            body.box = box;
        }
    }
    return true;
}

export function sweep({ from, to, driver, space }: Travel): TravelResult {
    const dx = to.x - from.x, dz = to.z - from.z, turn = to.yaw - from.yaw;
    // Bound even the outer corner's travel to less than one painted cell per sample.
    const radius = Math.hypot(from.width, from.depth) / 2;
    const reach = driver?.hoist && driver.load
        ? Math.hypot(driver.hoist.x, driver.hoist.z) + Math.hypot(driver.load.box.width, driver.load.box.depth) / 2
        : 0;
    const cornerTravel = Math.hypot(dx, dz) + Math.abs(turn) * Math.max(radius, reach, driver?.cart?.reach ?? 0);
    const steps = Math.max(1, Math.ceil(cornerTravel / collisionStride));
    const contacts = new Set<PlayObject>();
    const feet = driver?.bottom ?? (space.floor ?? 0) + (space.altitude ?? 0);
    const active = space.objects.filter((object) =>
        !object.open && !object.broken && overlapsHeight(object, feet, driver?.bounds.height ?? 1.8)
    );
    const path: Footprint[] = [];
    let box = from;
    let stopped = false;
    for (let i = 1; i <= steps; i++) {
        const candidate = {
            ...from,
            x: from.x + dx * i / steps,
            z: from.z + dz * i / steps,
            yaw: from.yaw + turn * i / steps
        };
        if (!canAdvance(candidate, driver, space) && !pushCargo({ from: box, to: candidate, driver, space })) {
            stopped = true;
            break;
        }
        box = candidate;
        path.push(box);
    }
    if (!path.length) {
        path.push(from);
    }
    for (const object of active) {
        const touched = object.item.solid
            ? touchesSolid(box, object.box, !!driver)
            : path.some((point) => intersects(point, object.box, !driver));
        if (touched) {
            contacts.add(object);
        }
    }
    return { box, contacts, stopped };
}
