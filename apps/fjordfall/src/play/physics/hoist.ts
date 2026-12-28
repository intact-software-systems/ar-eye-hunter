import { groundLevel } from '../../terrain/voxel-world.ts';
import { onGround, overlaps } from '../../world/geometry/footprint.ts';
import type { Footprint } from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';
import { blocked, type PlaySpace } from './play-space.ts';
import { rotateOffset } from './transport-contact.ts';

export interface Hoist {
    readonly reach: number;
    readonly x: number;
    readonly z: number;
    readonly yaw: number;
    readonly height: number;
    readonly top: number;
    readonly mount: number;
    readonly anchorX: number;
    readonly anchorZ: number;
}

export function suspendedBox(candidate: Footprint, cargo: PlayObject, hoist: Hoist) {
    const offset = rotateOffset(candidate.yaw, hoist.x, hoist.z);
    return { ...cargo.box, x: candidate.x + offset.x, z: candidate.z + offset.z, yaw: candidate.yaw + hoist.yaw };
}

export function clearVertical(cargo: PlayObject, space: PlaySpace, bottom: number) {
    const free = { ...space, objects: space.objects.filter((body) => body !== cargo) };
    return !blocked(cargo.box, free, {
        altitude: 1,
        bottom: Math.min(bottom, cargo.bottom),
        height: cargo.bounds.height + Math.abs(bottom - cargo.bottom)
    });
}

export function followHoist(driver: PlayObject, cargo: PlayObject) {
    const hoist = driver.hoist;
    if (!hoist) {
        return;
    }
    if (driver.broken) {
        driver.load = undefined;
        driver.hoist = undefined;
        cargo.carrier = undefined;
        cargo.settling = true;
        return;
    }
    cargo.box = suspendedBox(driver.box, cargo, hoist);
    cargo.floor = driver.floor;
    cargo.altitude = driver.elevation - driver.floor + hoist.height - (cargo.bounds.y - cargo.bounds.height / 2);
}

export function deliver(driver: PlayObject, cargo: PlayObject, space: PlaySpace) {
    followHoist(driver, cargo);
    const hoist = driver.hoist;
    if (!hoist) {
        return 'Load released.';
    }
    const floor = space.terrain ? groundLevel(space.terrain, cargo.box) : 0;
    if (floor <= -256 || !space.terrain && !onGround(cargo.box)) {
        return 'Find solid ground.';
    }
    let landing = floor;
    for (const other of space.objects) {
        if (
            other === cargo || other.broken || other.open || other.heldBy || !other.item.solid || other.carrier ||
            space.occupied.has(other)
        ) {
            continue;
        }
        if (overlaps(cargo.box, other.box) && other.deck <= cargo.bottom + 1e-8) {
            landing = Math.max(landing, other.deck);
        }
    }
    if (driver.elevation - landing - (hoist.height < 0 ? cargo.bounds.height : 0) > hoist.reach + 1e-8) {
        return 'Descend closer to deliver.';
    }
    if (landing > cargo.bottom + 1e-8 || !clearVertical(cargo, space, landing)) {
        return 'Make room below the load.';
    }
    cargo.floor = floor;
    cargo.placementHeight = landing - floor - (cargo.bounds.y - cargo.bounds.height / 2);
    cargo.altitude = 0;
    cargo.carrier = undefined;
    driver.hoist = undefined;
    driver.load = undefined;
    driver.delivered = cargo;
    return 'Delivered ' + cargo.item.name;
}
