import { Either } from '@shared/resilience/Either.ts';

import type { GroundPoint } from '../../world/fjord-world.ts';
import { findSpot, spotSearchOrigin } from '../../world/release/find-spot.ts';
import type { SwimmerView } from '../swimming/swimmer-view.ts';
import { canSwim } from '../swimming/swimming-space.ts';
import type { SimulationState } from './simulation-state.ts';
import { steeredHome } from './steered-home.ts';

const swimNearRadius = 12;

export function withinSwimReach(from: GroundPoint, target: GroundPoint) {
    const origin = spotSearchOrigin(target);
    return Math.hypot(origin.x - from.x, origin.z - from.z) <= swimNearRadius;
}

export function canSwimNearby(view: SwimmerView | 'Fly' | undefined) {
    return view !== 'Fly' && view?.mode === 'Become' && !view.ashore;
}

export function swimNear(
    session: SimulationState,
    view: SwimmerView,
    target: GroundPoint
): Either<string, GroundPoint> {
    const body = session.byId.get(view.id);
    const item = session.world.objects.find((object) => object.id === view.id);
    if (!body || !item?.swim || view.mode !== 'Become') {
        return Either.ofLeft('Take control of a swimmer first.');
    }
    const pose = steeredHome(session, item, view);
    if (typeof pose === 'string') {
        return Either.ofLeft(pose);
    }
    const pending = { ...pose, x: target.x, z: target.z, swim: { ...item.swim, homeDepth: .12 } };
    const spot = findSpot(session.world, { pending, radius: swimNearRadius }, 'Water');
    if (typeof spot === 'string') {
        return Either.ofLeft(spot);
    }

    // A saved home can be clear while a moving neighbour occupies the water.
    const { x, z } = spot;
    const yaw = target.x === x && target.z === z ? body.box.yaw : Math.atan2(target.z - z, x - target.x);
    const box = { ...body.box, x, z, yaw };
    const altitude = -body.bounds.height - .12;
    if (!canSwim(body, session.space(), { box, altitude })) {
        return Either.ofLeft('Choose open water closer to home.');
    }
    body.box = box;
    body.altitude = altitude;
    return Either.ofRight({ x, z });
}
