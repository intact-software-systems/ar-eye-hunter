import { coveWaterDepth, coveWaterLevel } from '../world/cove.ts';
import type { GroundPoint } from '../world/fjord-world.ts';
import type { Terrain } from './landscapes.ts';
import { groundLevel, terrainCell } from './voxel-world.ts';

export interface SwimClearance {
    readonly radius: number;
    readonly height: number;
}

// Reserve a square around the turning circle so every heading fits, even at shore.
export function swimmingWater(terrain: Terrain | undefined, point: GroundPoint, clearance: SwimClearance) {
    const { radius, height } = clearance;
    if (!terrain) {
        const depth = coveWaterDepth(point, radius, radius);
        return depth > 0 && height <= depth;
    }
    const bottom = -Math.ceil(height);
    for (let x = Math.floor(point.x - radius); x < point.x + radius; x++) {
        for (let z = Math.floor(point.z - radius); z < point.z + radius; z++) {
            for (let y = -1; y >= bottom; y--) {
                if (terrainCell(terrain, { x, z, y }) !== 'Water') {
                    return false;
                }
            }
            if (groundLevel(terrain, { x, z }) !== 0) {
                return false;
            }
        }
    }
    return true;
}

export function blockedChannel(water: GroundPoint, shore: GroundPoint, obstacle: GroundPoint & { radius: number; }) {
    const z = Math.max(water.z, Math.min(shore.z, obstacle.z));
    return Math.hypot(obstacle.x - water.x, obstacle.z - z) < obstacle.radius + 1;
}

export function cameraDepth(terrain: Terrain | undefined, point: GroundPoint & { readonly y: number; }) {
    if (!terrain) {
        return Math.max(0, coveWaterLevel - point.y);
    }
    const cell = { x: Math.floor(point.x), y: Math.floor(point.y), z: Math.floor(point.z) };
    while (terrainCell(terrain, cell) === 'Water') {
        cell.y++;
    }
    return Math.max(0, cell.y - point.y);
}
