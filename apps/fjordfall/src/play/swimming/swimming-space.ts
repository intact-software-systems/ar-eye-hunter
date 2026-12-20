import { computeSize, computeVolume } from '../../drawing/extrusion.ts';
import { shoreFromWater } from '../../terrain/lagoon-sites.ts';
import { swimmingWater } from '../../terrain/swimming-water.ts';
import { waterCurrent } from '../../terrain/water-current.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import { overlaps } from '../../world/geometry/footprint.ts';
import type { PlaySpace } from '../physics/play-space.ts';
import type { PlayObject } from '../play-object.ts';
import type { SwimContext } from './swim.ts';

export function swimClearance(item: WorldObject) {
    const size = computeSize(computeVolume(item.sketch), item.scale);
    return { radius: Math.hypot(size.width, size.depth) / 2, height: size.height + .32 };
}

export function swimShore(world: FjordWorld) {
    const fish = world.objects.findLast((item) => item.swim);
    const terrain = world.terrain;
    if (!fish || !terrain) {
        return;
    }
    return shoreFromWater(terrain, fish);
}

export interface SwimPosition {
    readonly box: PlayObject['box'];
    readonly altitude: number;
}

export function turnInPlace(body: PlayObject, space: PlaySpace, yaw: number) {
    const box = { ...body.box, yaw };
    if (canSwim(body, space, { box, altitude: body.altitude })) {
        body.box = box;
        return true;
    }
    return false;
}

export function avoidObstacle(body: PlayObject, space: PlaySpace, stride: number) {
    const { x, z, yaw } = body.box;
    if (turnInPlace(body, space, yaw + .12)) {
        return;
    }
    // A long swimmer may need to clear a narrow gap before turning.
    for (const move of [stride, -stride]) {
        const box = { ...body.box, x: x - move * Math.cos(yaw), z: z + move * Math.sin(yaw) };
        if (canSwim(body, space, { box, altitude: body.altitude })) {
            body.box = box;
            break;
        }
    }
}

export function canSwim(
    body: PlayObject,
    space: PlaySpace,
    { box, altitude }: SwimPosition
) {
    const settings = body.item.swim;
    if (!settings || !space.terrain) {
        return false;
    }
    if (settings.mode === 'Stay nearby' && Math.hypot(box.x - body.item.x, box.z - body.item.z) > settings.radius) {
        return false;
    }
    if (
        space.objects.some((other) =>
            other !== body && !other.broken && (other.item.solid || other.item.swim) && overlaps(box, other.box)
        )
    ) {
        return false;
    }
    return swimmingWater(space.terrain, box, { radius: Math.hypot(box.width, box.depth) / 2, height: -altitude });
}

export function drift(body: PlayObject, context: SwimContext, { box, altitude }: SwimPosition) {
    const { space, tick, step } = context;
    if (!space.terrain || body.item.swim?.mode === 'Follow path') {
        return box;
    }
    const current = waterCurrent(space.terrain, box, tick * step);
    if (!current) {
        return box;
    }
    const offset = { ...box, x: box.x + current.x * step, z: box.z + current.z * step };
    return canSwim(body, space, { box: offset, altitude }) ? offset : box;
}
