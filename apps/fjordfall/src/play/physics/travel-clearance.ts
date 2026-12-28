import { surfaceAllows } from '../../terrain/travel-surface.ts';
import { groundLevel, supportAt } from '../../terrain/voxel-world.ts';
import { coveWaterLevel } from '../../world/cove.ts';
import { onGround, type Footprint } from '../../world/geometry/footprint.ts';
import { computeWaterDepth } from '../../world/geometry/placement-bounds.ts';
import type { PlayObject } from '../play-object.ts';
import { suspendedBox } from './hoist.ts';
import { blocked, obstructed, type PlaySpace } from './play-space.ts';

export function canAdvance(candidate: Footprint, driver: PlayObject | undefined, space: PlaySpace) {
    if (driver?.cart && !driver.cart.clear(candidate, space)) {
        return false;
    }
    if (!space.terrain && (Math.abs(candidate.x) > 18 || candidate.z > 18 || candidate.z < -42)) {
        return false;
    }
    if (!driver) {
        return !blocked(candidate, space, false);
    }
    if (
        !space.terrain && driver.floor === coveWaterLevel && driver.baseElevation < .1 &&
        !computeWaterDepth(undefined, candidate)
    ) {
        return false;
    }
    if (!space.terrain && driver.altitude < .1 && onGround(driver.box) && !onGround(candidate)) {
        return false;
    }
    if (driver.item.abilities?.rideable && space.occupied.has(driver) && driver.riderBlocked(candidate, space)) {
        return false;
    }
    if (driver.load) {
        space = { ...space, objects: space.objects.filter((other) => other !== driver.load) };
        if (!clearDeck(candidate, driver, space)) {
            return false;
        }
    }
    if (!surfaceAllows(driver, candidate, space)) {
        return false;
    }
    const afloat = !space.terrain && !onGround(candidate) &&
        (driver.material === 'Wood' || driver.item.abilities?.enabled.includes('Float') === true);
    return !blocked(candidate, space, {
        diving: driver.submarine,
        altitude: driver.altitude,
        height: driver.bounds.height,
        bottom: driver.bottom,
        afloat
    });
}

export function clearLanding(driver: PlayObject, space: PlaySpace) {
    const free = { ...space, objects: space.objects.filter((other) => other !== driver.load) };
    return clearDeck(driver.box, driver, free) &&
        !obstructed({
            body: driver.box,
            space: free,
            feet: driver.bottom,
            height: driver.bounds.height,
            driving: true
        });
}

function clearDeck(candidate: Footprint, driver: PlayObject, space: PlaySpace) {
    const cargo = driver.load;
    if (!cargo) {
        return true;
    }
    const floor = space.terrain ? supportAt({ world: space.terrain, point: candidate, feet: driver.floor }) : 0;
    const rise = (floor ?? driver.floor) - driver.floor;
    if (driver.hoist) {
        const body = suspendedBox(candidate, cargo, driver.hoist);
        const feet = driver.elevation + driver.hoist.height +
            (driver.altitude > 0 ? Math.max(0, rise - driver.altitude) : rise);
        if (feet < -1e-8 && !space.terrain) {
            return false;
        }
        if (space.terrain && groundLevel(space.terrain, body) > feet + 1e-8) {
            return false;
        }
        if (!space.terrain && (Math.abs(body.x) > 18 || body.z > 18 || body.z < -42)) {
            return false;
        }
        return !blocked(body, space, { altitude: 1, bottom: feet, height: cargo.bounds.height });
    }
    const bottom = driver.deck + (driver.altitude > 0 ? Math.max(-driver.altitude, rise) : rise);
    return !obstructed({
        body: { ...cargo.box, x: candidate.x, z: candidate.z },
        space,
        feet: bottom,
        height: cargo.bounds.height,
        driving: true,
        platform: driver
    });
}
