import { BLOCK_SIZE } from '../../drawing/extrusion.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import { overlaps, type Footprint } from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';

export const radius = 0.32;
export const collisionStride = BLOCK_SIZE / 3;

export function walkingFootprint(point: GroundPoint): Footprint {
    return { x: point.x, z: point.z, yaw: 0, width: 2 * radius, depth: 2 * radius };
}

export function intersects(body: Footprint, box: Footprint, walking: boolean) {
    return walking ? computeDistance(body, box) < radius : overlaps(body, box);
}

export function overlapsWalker(walker: { elevation: number; }, feet: number, height: number) {
    return feet < walker.elevation + 1.8 - 1e-8 && feet + height > walker.elevation + 1e-8;
}

export function overlapsHeight(object: PlayObject, feet: number, height: number) {
    const bottom = object.bottom;
    return feet < bottom + object.bounds.height - 1e-8 && feet + height > bottom + 1e-8;
}

export function touchesSolid(box: Footprint, target: Footprint, driving: boolean) {
    if (!driving) {
        return computeDistance(box, target) < radius + collisionStride;
    }
    const reach = { ...box, width: box.width + 2 * collisionStride, depth: box.depth + 2 * collisionStride };
    return overlaps(reach, target);
}

export function computeDistance(point: GroundPoint, box: Footprint) {
    const local = toLocal(point, box);
    return Math.hypot(Math.max(0, Math.abs(local.x) - box.width / 2), Math.max(0, Math.abs(local.z) - box.depth / 2));
}

function toLocal(point: GroundPoint, box: Footprint): GroundPoint {
    const dx = point.x - box.x, dz = point.z - box.z;
    return { x: dx * Math.cos(box.yaw) - dz * Math.sin(box.yaw), z: dx * Math.sin(box.yaw) + dz * Math.cos(box.yaw) };
}
