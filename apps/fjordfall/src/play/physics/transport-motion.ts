import { groundLevel } from '../../terrain/voxel-world.ts';
import {
    onGround,
    overlaps,
    type Footprint
} from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';
import { collisionStride } from './collision.ts';
import { resolveBlocker, type PlaySpace } from './play-space.ts';

interface Destination {
    readonly x: number;
    readonly z: number;
    readonly bottom: number;
}

function surface(space: PlaySpace, box: Footprint) {
    return space.terrain ? groundLevel(space.terrain, box) : onGround(box) ? 0 : undefined;
}

export function moveParcel(cargo: PlayObject, target: Destination, space: PlaySpace) {
    const free = { ...space, objects: space.objects.filter((body) => body !== cargo) };
    const { x, z } = cargo.box;
    const bottom = cargo.bottom;
    const dx = target.x - x, dz = target.z - z, dy = target.bottom - bottom;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / collisionStride));
    for (let i = 1; i <= steps; i++) {
        const fraction = i / steps;
        const box = { ...cargo.box, x: x + dx * fraction, z: z + dz * fraction };
        const feet = bottom + dy * fraction;
        const floor = surface(space, box);
        if (floor === undefined || floor <= -256 || feet < floor - 1e-8) {
            space.machineTrial?.block(cargo, 'terrain');
            return false;
        }
        const blocker = resolveBlocker(box, free, { altitude: 1, bottom: feet, height: cargo.bounds.height });
        if (blocker !== undefined) {
            space.machineTrial?.block(cargo, blocker);
            return false;
        }
        cargo.box = box;
        cargo.floor = floor;
        cargo.altitude = 0;
        cargo.placementHeight = feet - floor - (cargo.bounds.y - cargo.bounds.height / 2);
    }
    return true;
}

export function releaseParcel(cargo: PlayObject, space: PlaySpace) {
    cargo.grip = undefined;
    cargo.carrier = undefined;
    let landing = surface(space, cargo.box) ?? cargo.bottom;
    for (const body of space.objects) {
        if (
            body !== cargo && body.item.solid && !body.broken && !body.open && !body.heldBy &&
            body.deck <= cargo.bottom + 1e-8 && overlaps(body.box, cargo.box)
        ) {
            landing = Math.max(landing, body.deck);
        }
    }
    cargo.settling = landing < cargo.bottom - 1e-8 && !moveParcel(cargo, { ...cargo.box, bottom: landing }, space);
}
