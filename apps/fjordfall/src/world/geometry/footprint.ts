import { computeSize, computeVolume } from '../../drawing/extrusion.ts';
import { COVE_GROUND, SPAWN } from '../cove.ts';
import type { GroundPoint, WorldObject } from '../fjord-world.ts';

export interface Footprint extends GroundPoint {
    readonly width: number;
    readonly depth: number;
    readonly yaw: number;
}
export function computeFootprint(item: WorldObject, volume = computeVolume(item.sketch)): Footprint {
    const { width, depth } = computeSize(volume, item.scale);
    return { x: item.x, z: item.z, width, depth, yaw: item.turns * Math.PI / 2 + (item.headingOffset ?? 0) };
}
export const spawnPad: Footprint = { ...SPAWN, width: 2, depth: 2, yaw: 0 };
export function projectedRadius(box: Footprint, axis: number) {
    return (Math.abs(Math.cos(box.yaw - axis)) * box.width + Math.abs(Math.sin(box.yaw - axis)) * box.depth) / 2;
}
export function overlaps(a: Footprint, b: Footprint) {
    for (const axis of [a.yaw, b.yaw]) {
        for (const direction of [axis, axis + Math.PI / 2]) {
            const distance = Math.abs((a.x - b.x) * Math.cos(direction) - (a.z - b.z) * Math.sin(direction));
            if (distance >= projectedRadius(a, direction) + projectedRadius(b, direction) - 1e-8) {
                return false;
            }
        }
    }
    return true;
}
export function onGround(box: Footprint) {
    const x = projectedRadius(box, 0), z = projectedRadius(box, Math.PI / 2);
    const [near, bridge, far] = COVE_GROUND;
    if (box.z + z > near.maxZ || box.z - z < far.minZ) {
        return false;
    }
    const bounds = box.z - z >= near.minZ ? near : box.z + z <= far.maxZ ? far : bridge;
    return box.x - x >= bounds.minX && box.x + x <= bounds.maxX;
}

// Interactions use horizontal reach, including for raised gates. The projected
// face is convex, so its nearest point is on an edge unless it spans the player.
export function faceDistance(face: readonly GroundPoint[]) {
    let previous = face[face.length - 1];
    let nearest = Infinity;
    let left = false, right = false;
    for (const point of face) {
        const cross = previous.x * point.z - previous.z * point.x;
        left ||= cross < 0;
        right ||= cross > 0;
        const dx = point.x - previous.x, dz = point.z - previous.z;
        const lengthSquared = dx * dx + dz * dz;
        const projection = -(previous.x * dx + previous.z * dz);
        const t = lengthSquared ? Math.max(0, Math.min(1, projection / lengthSquared)) : 0;
        nearest = Math.min(nearest, Math.hypot(previous.x + t * dx, previous.z + t * dz));
        previous = point;
    }
    return left === right ? nearest : 0;
}
