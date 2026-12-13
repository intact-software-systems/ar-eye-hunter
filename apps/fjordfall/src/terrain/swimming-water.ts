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

const viewingDistance = 10;
function clearChannel(terrain: Terrain, shore: GroundPoint) {
    const x = Math.floor(shore.x);
    for (let distance = 1; distance <= viewingDistance; distance++) {
        const z = Math.floor(shore.z) - distance;
        if (terrainCell(terrain, { x, z, y: -1 }) !== 'Water' || groundLevel(terrain, { x, z }) !== 0) {
            return false;
        }
    }
    return true;
}

function* banks(terrain: Terrain) {
    for (let ring = 0; ring <= Math.min(96, terrain.size / 2); ring++) {
        for (let offset = -ring; offset <= ring; offset++) {
            for (const [x, z] of [[offset, -ring], [offset, ring], [-ring, offset], [ring, offset]]) {
                if (terrainCell(terrain, { x, z, y: -1 }) === 'Water') {
                    continue;
                }
                const shore = { x: x + .5, z: z + .5 };
                if (groundLevel(terrain, shore) === 0 && clearChannel(terrain, shore)) {
                    yield shore;
                }
            }
        }
    }
}

export function lagoonSites(
    terrain: Terrain,
    clearance: SwimClearance,
    occupied: readonly (GroundPoint & { radius: number; })[] = []
) {
    const margin = { ...clearance, radius: clearance.radius + 1 };
    const sites: { water: GroundPoint; shore: GroundPoint; }[] = [];
    for (const shore of banks(terrain)) {
        const water = { x: shore.x, z: shore.z - viewingDistance };
        if (sites.some((site) => Math.hypot(site.water.x - water.x, site.water.z - water.z) < margin.radius)) {
            continue;
        }
        if (
            occupied.some((other) =>
                Math.hypot(other.x - water.x, other.z - water.z) < margin.radius + other.radius ||
                Math.hypot(other.x - shore.x, other.z - shore.z) < 1 + other.radius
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
