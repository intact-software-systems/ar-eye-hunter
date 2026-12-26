import { groundLevel, inside } from '../../terrain/voxel-world.ts';
import type { Footprint } from '../../world/geometry/footprint.ts';
import { obstructed } from '../physics/play-space.ts';
import type { PlayObject } from '../play-object.ts';
import type { SwimContext } from './swim.ts';
import { steerSwimmer } from './swimmer-view.ts';
import { canSwim } from './swimming-space.ts';

// Reserve a swim position independently of the live excursion. Leave the
// saved route, waypoint index and world object untouched.
export function travelAshore(body: PlayObject, context: SwimContext) {
    const { steering, space, step } = context;
    const design = body.item.travelDesign;
    if (!steering?.ashore || steering.id !== body.item.id || !design || body.breach) {
        return returnToWater(body, context);
    }
    const legs = !!(design.gait || design.wheels);
    if (!legs && !design.wings) {
        return false;
    }
    body.waterReturn ??= body.box;
    const lift = design.wings ? (steering.input.lift ?? 0) * 3 * step : 0;
    const altitude = Math.max(legs ? 0 : 1, Math.min(4, body.altitude + lift));
    const { box } = steerSwimmer(body, steering.input, step);
    const level = resolveGround(space.terrain, box);
    if (level === undefined || level > body.floor + Math.max(1, body.altitude)) {
        return true;
    }
    const floor = level;
    const nextAltitude = body.altitude > 0
        ? Math.min(4, Math.max(legs ? 0 : 1, body.floor + altitude - floor))
        : altitude;
    if (
        obstructed({
            body: box,
            space,
            feet: floor + nextAltitude,
            height: body.bounds.height,
            driving: true,
            platform: body
        })
    ) {
        return true;
    }
    if (nextAltitude < .1) {
        body.groundMetres += Math.sign(steering.input.move) * Math.hypot(box.x - body.box.x, box.z - body.box.z);
    }
    body.floor = floor;
    body.altitude = nextAltitude;
    body.box = box;
    return true;
}

function resolveGround(terrain: SwimContext['space']['terrain'], box: Footprint) {
    if (!terrain) {
        return;
    }
    const radius = Math.hypot(box.width, box.depth) / 2;
    let level = -256;
    for (let x = Math.floor(box.x - radius); x < box.x + radius; x++) {
        for (let z = Math.floor(box.z - radius); z < box.z + radius; z++) {
            if (!inside(terrain, x, z)) {
                return;
            }
            level = Math.max(level, groundLevel(terrain, { x, z }));
        }
    }
    return level === -256 ? undefined : level;
}
// A moving neighbour may have entered the launch spot. Check a bounded
// ring around it instead of teleporting to an unrelated lake.
function* landings(body: PlayObject, start: Footprint) {
    yield body.box;
    yield start;
    yield { ...start, x: body.item.x, z: body.item.z };
    for (let distance = 1; distance <= 8; distance++) {
        for (const direction of [-1, 1]) {
            yield { ...start, x: start.x + distance * direction };
            yield { ...start, z: start.z + distance * direction };
        }
    }
}
function returnToWater(body: PlayObject, { space }: SwimContext) {
    if (!body.waterReturn) {
        return false;
    }
    const altitude = -body.bounds.height - .12;
    for (const target of landings(body, body.waterReturn)) {
        if (!canSwim(body, space, { box: target, altitude })) {
            continue;
        }
        body.box = target;
        body.floor = 0;
        body.altitude = altitude;
        body.waterReturn = undefined;
        break;
    }
    return true;
}
