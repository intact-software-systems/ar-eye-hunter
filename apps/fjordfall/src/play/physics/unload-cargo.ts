import { supportAt } from '../../terrain/voxel-world.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import { overlaps, projectedRadius, type Footprint } from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';
import { overlapsHeight, touchesSolid } from './collision.ts';
import { blocked, type PlaySpace } from './play-space.ts';
import { availableCargo } from './sweep.ts';

export function resolveLift(driver: PlayObject, space: PlaySpace) {
    if (
        !space.inventions || driver.altitude >= .1 || driver.item.abilities?.rideable || driver.load ||
        driver.item.behavior?.kind === 'Carry' || space.objects.some((body) => body.carrier === driver)
    ) {
        return;
    }
    return space.objects.find((cargo) =>
        cargo !== driver && cargo.item.cargo === 'Lift' && availableCargo(cargo, space) &&
        overlapsHeight(cargo, driver.bottom, driver.bounds.height) && touchesSolid(driver.box, cargo.box, true) &&
        clearLift(driver, cargo, { space, box: cargo.box, bottom: cargo.bottom })
    );
}

interface LiftEndpoint {
    readonly space: PlaySpace;
    readonly box: Footprint;
    readonly bottom: number;
}

function clearLift(driver: PlayObject, cargo: PlayObject, { space, box, bottom }: LiftEndpoint) {
    const free = { ...space, objects: space.objects.filter((body) => body !== cargo && body !== driver) };
    const height = cargo.bounds.height;
    if (
        blocked(box, free, {
            altitude: 1,
            bottom: Math.min(bottom, driver.deck),
            height: height + Math.abs(driver.deck - bottom)
        })
    ) {
        return false;
    }
    const dx = driver.box.x - box.x, dz = driver.box.z - box.z;
    const steps = Math.ceil(Math.hypot(dx, dz) / .03);
    for (let i = 1; i <= steps; i++) {
        const point = { ...box, x: box.x + dx * i / steps, z: box.z + dz * i / steps };
        if (blocked(point, free, { altitude: 1, bottom: driver.deck, height })) {
            return false;
        }
    }
    return true;
}

export function unloadCargo(cargo: PlayObject, anchor: PlayObject, space: PlaySpace) {
    const carrier = cargo.carrier;
    if (!carrier) {
        return;
    }
    const landAt = ({ x, z }: GroundPoint) => {
        const box = { ...cargo.box, x, z };
        const floor = space.terrain ? supportAt({ world: space.terrain, point: box, feet: anchor.floor }) : 0;
        if (floor === undefined || (!carrier.broken && overlaps(box, carrier.box))) {
            return false;
        }
        if (carrier.load === cargo && !carrier.broken && !clearLift(carrier, cargo, { space, box, bottom: floor })) {
            return false;
        }
        if (
            blocked(box, { ...space, floor, objects: space.objects.filter((body) => body !== cargo) }, {
                altitude: 0,
                height: cargo.bounds.height
            })
        ) {
            return false;
        }
        cargo.box = box;
        cargo.floor = floor;
        cargo.altitude = 0;
        if (carrier.load === cargo) {
            carrier.load = undefined;
        }
        cargo.carrier = undefined;
        return true;
    };
    if (carrier.broken && landAt(carrier.box)) {
        return;
    }
    // Try each face of the dock or wreck, allowing for a different cargo orientation.
    for (let side = 0; side < 4; side++) {
        const axis = anchor.box.yaw + side * Math.PI / 2;
        const offset = projectedRadius(anchor.box, axis) + projectedRadius(cargo.box, axis) +
            (carrier.load === cargo ? .08 : .01);
        if (landAt({ x: anchor.box.x + offset * Math.cos(axis), z: anchor.box.z - offset * Math.sin(axis) })) {
            return;
        }
    }
}
