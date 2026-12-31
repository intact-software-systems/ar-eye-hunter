import type { GroundPoint } from '../world/fjord-world.ts';
import type { Terrain } from './landscapes.ts';
import {
    blockedChannel,
    swimmingWater,
    type SwimClearance
} from './swimming-water.ts';
import {
    groundLevel,
    inside,
    terrainCell
} from './voxel-world.ts';

export const lagoonSearchRadius = 16;

interface LagoonSearch extends SwimClearance {
    readonly near?: GroundPoint;
}

const viewingDistance = 10;

export function shoreFromWater(terrain: Terrain, water: GroundPoint) {
    const x = Math.floor(water.x);
    for (let distance = 1; distance <= 14; distance++) {
        const z = Math.floor(water.z) + distance;
        if (groundLevel(terrain, { x, z }) !== 0) {
            return;
        }
        if (terrainCell(terrain, { x, z, y: -1 }) !== 'Water') {
            return distance >= 4 ? { x: x + .5, z: z + .5 } : undefined;
        }
    }
}

function* bankOffsets(limit: number) {
    for (let ring = 0; ring <= limit; ring++) {
        for (let offset = -ring; offset <= ring; offset++) {
            yield [offset, -ring];
            yield [offset, ring];
            yield [-ring, offset];
            yield [ring, offset];
        }
    }
}

function* banks(terrain: Terrain, near: GroundPoint | undefined) {
    // Prefer the selected water cell. Only suggestions need the default ten-block framing.
    if (near) {
        const water = { x: Math.floor(near.x) + .5, z: Math.floor(near.z) + .5 };
        const shore = shoreFromWater(terrain, water);
        if (shore) {
            yield { shore, water };
        }
    }
    const centerX = near ? Math.floor(near.x) : 0;
    const centerZ = near ? Math.floor(near.z) + viewingDistance : 0;
    const limit = near ? lagoonSearchRadius : Math.min(96, terrain.size / 2);
    for (const [dx, dz] of bankOffsets(limit)) {
        const x = centerX + dx, z = centerZ + dz;
        if (!inside(terrain, x, z) || terrainCell(terrain, { x, z, y: -1 }) === 'Water') {
            continue;
        }
        const shore = { x: x + .5, z: z + .5 };
        const water = { x: shore.x, z: shore.z - viewingDistance };
        if (near && Math.hypot(water.x - near.x, water.z - near.z) > limit) {
            continue;
        }
        if (shoreFromWater(terrain, water)?.z === shore.z) {
            yield { shore, water };
        }
    }
}

export function lagoonSites(
    terrain: Terrain,
    clearance: LagoonSearch,
    occupied: readonly (GroundPoint & { radius: number; })[] = []
) {
    const margin = { ...clearance, radius: clearance.radius + 1 };
    const sites: { water: GroundPoint; shore: GroundPoint; }[] = [];
    for (const { shore, water } of banks(terrain, clearance.near)) {
        if (sites.some((site) => Math.hypot(site.water.x - water.x, site.water.z - water.z) < margin.radius)) {
            continue;
        }
        if (
            occupied.some((other) =>
                Math.hypot(other.x - water.x, other.z - water.z) < margin.radius + other.radius ||
                blockedChannel(water, shore, other)
            )
        ) {
            continue;
        }
        if (swimmingWater(terrain, water, margin)) {
            sites.push({ water, shore });
            if (sites.length === 8) {
                break;
            }
        }
    }
    return sites;
}
