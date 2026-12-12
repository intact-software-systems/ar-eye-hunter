import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import { COVE_GROUND, SPAWN } from './cove.ts';
import type { GroundPoint, WorldObject } from './fjord-world.ts';

export interface Footprint extends GroundPoint {
    readonly width: number;
    readonly depth: number;
    readonly yaw: number;
}
export function computeFootprint(item: WorldObject, volume = computeVolume(item.sketch)): Footprint {
    const { width, depth } = computeSize(volume);
    return { x: item.x, z: item.z, width, depth, yaw: item.turns * Math.PI / 2 };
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
