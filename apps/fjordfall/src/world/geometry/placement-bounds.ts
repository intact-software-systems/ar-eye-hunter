import { computeSize, computeVolume } from '../../drawing/extrusion.ts';
import { groundLevel, terrainCell } from '../../terrain/voxel-world.ts';
import { coveWaterDepth, coveWaterLevel } from '../cove.ts';
import type { FjordWorld, WorldObject } from '../fjord-world.ts';
import { computeFootprint, onGround, projectedRadius, type Footprint } from './footprint.ts';

export function supported(terrain: FjordWorld['terrain'], box: Footprint) {
    if (!terrain) {
        return onGround(box);
    }
    const dx = projectedRadius(box, 0), dz = projectedRadius(box, Math.PI / 2);
    for (let x = Math.floor(box.x - dx); x < Math.ceil(box.x + dx); x++) {
        for (let z = Math.floor(box.z - dz); z < Math.ceil(box.z + dz); z++) {
            if (groundLevel(terrain, { x, z }) <= -256) {
                return false;
            }
        }
    }
    return true;
}
export interface PlacementBounds extends Footprint {
    readonly bottom: number;
    readonly top: number;
    readonly depthIssue: string | undefined;
}

export function canLower(item: WorldObject) {
    return !item.swim && !item.abilities && !item.behavior && !item.group && !item.cargo && !item.rules.length;
}

export function computeWaterDepth(terrain: FjordWorld['terrain'], box: Footprint) {
    const dx = projectedRadius(box, 0), dz = projectedRadius(box, Math.PI / 2);
    if (!terrain) {
        return coveWaterDepth(box, dx, dz);
    }
    if (Math.abs(box.x) + dx > terrain.size / 2 || Math.abs(box.z) + dz > terrain.size / 2) {
        return 0;
    }
    const level = groundLevel(terrain, box);
    let depth = 32;
    for (let x = Math.floor(box.x - dx + 1e-8); x < box.x + dx - 1e-8; x++) {
        for (let z = Math.floor(box.z - dz + 1e-8); z < box.z + dz - 1e-8; z++) {
            if (groundLevel(terrain, { x, z }) !== level) {
                return 0;
            }
            let water = 0;
            while (water < depth && terrainCell(terrain, { x, z, y: level - water - 1 }) === 'Water') {
                water++;
            }
            depth = water;
        }
    }
    return depth;
}

export function fliesOverWater(item: WorldObject) {
    const enabled = item.abilities?.enabled;
    return enabled?.includes('Fly') && !enabled.includes('Float');
}

export function coveFloor(item: WorldObject, box: Footprint) {
    return !fliesOverWater(item) && computeWaterDepth(undefined, box) > 0 ? coveWaterLevel : 0;
}

export function placementBounds(
    item: WorldObject,
    terrain?: FjordWorld['terrain'],
    volume = computeVolume(item.sketch)
): PlacementBounds {
    const footprint = computeFootprint(item, volume);
    const floor = terrain ? groundLevel(terrain, item) : coveFloor(item, footprint);
    const bottom = floor + (item.height ?? 0);
    const depth = -(item.height ?? 0);
    return {
        ...footprint,
        depthIssue: depth <= 0 ? undefined : !canLower(item)
            ? 'Raise to the surface before adding motion or grouping.'
            : depth > computeWaterDepth(terrain, footprint)
            ? 'Find deeper water or raise to the surface.'
            : undefined,
        bottom,
        top: bottom + computeSize(volume, item.scale).height
    };
}
