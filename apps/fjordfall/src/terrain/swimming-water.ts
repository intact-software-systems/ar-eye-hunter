import type { GroundPoint } from '../world/fjord-world.ts';
import type { Terrain } from './landscapes.ts';
import { groundLevel, terrainCell } from './voxel-world.ts';

export interface SwimClearance {
    readonly radius: number;
    readonly height: number;
}

// Reserve a square around the turning circle so every heading fits, even at shore.
export function swimmingWater(terrain: Terrain, point: GroundPoint, clearance: SwimClearance) {
    const { radius, height } = clearance;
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

export function findLagoon(terrain: Terrain, clearance: SwimClearance) {
    const margin = { ...clearance, radius: clearance.radius + 1 };
    for (let ring = 0; ring <= Math.min(96, terrain.size / 2); ring++) {
        for (let offset = -ring; offset <= ring; offset++) {
            for (const [dx, dz] of [[offset, -ring], [offset, ring], [-ring, offset], [ring, offset]]) {
                const shore = { x: dx + .5, z: dz + .5 };
                if (terrainCell(terrain, { x: dx, z: dz, y: -1 }) === 'Water' || groundLevel(terrain, shore) !== 0) {
                    continue;
                }
                for (let distance = 1; distance <= 10; distance++) {
                    const point = { x: dx, z: dz - distance };
                    if (terrainCell(terrain, { ...point, y: -1 }) !== 'Water' || groundLevel(terrain, point) !== 0) {
                        break;
                    }
                    if (distance < 10) {
                        continue;
                    }
                    const water = { x: shore.x, z: shore.z - distance };
                    if (swimmingWater(terrain, water, margin)) {
                        return { water, shore };
                    }
                }
            }
        }
    }
}
