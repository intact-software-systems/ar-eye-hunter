import type { WorldObject } from '../world/fjord-world.ts';
import { computeFootprint, overlaps } from '../world/geometry/footprint.ts';
import type { Terrain } from './landscapes.ts';
import { groundLevel, terrainCell } from './voxel-world.ts';

export const shellBank = { x: -2.5, z: 17.5 } as const;
// Every wake in this rectangle can lead to the shell. The upper bounds are exclusive.
export const shellApproach = { minX: -5, maxX: 17, minZ: 18, maxZ: 30 } as const;

export const shellBankBounds = { x: 0, z: shellBank.z, width: 10, depth: 1.5, yaw: 0 };
const { minX, maxX, minZ, maxZ } = shellApproach;
const channel = {
    x: (minX + maxX) / 2,
    z: (minZ + maxZ) / 2,
    width: maxX - minX,
    depth: maxZ - minZ,
    yaw: 0
};

export function hasShellBank(terrain?: Terrain, objects: Iterable<{ readonly item: WorldObject; }> = []) {
    if (terrain?.landscape !== 'Archipelago' || terrain.generation || terrain.seed !== 715 || terrain.size !== 256) {
        return false;
    }
    for (let x = -shellBankBounds.width / 2; x < shellBankBounds.width / 2; x++) {
        const z = Math.floor(shellBankBounds.z);
        if (groundLevel(terrain, { x, z }) !== 0 || terrainCell(terrain, { x, y: -1, z }) === 'Water') {
            return false;
        }
    }
    // An edited dock can leave the water intact underneath it.
    for (let x = minX; x < maxX; x++) {
        for (let z = minZ; z < maxZ; z++) {
            if (groundLevel(terrain, { x, z }) !== 0 || terrainCell(terrain, { x, y: -1, z }) !== 'Water') {
                return false;
            }
        }
    }
    for (const { item } of objects) {
        if (
            item.swim || item.behavior ||
            item.abilities?.enabled.some((ability) =>
                ability === 'Drive' || ability === 'Fly' || ability === 'Follow' || ability === 'Move'
            )
        ) {
            continue;
        }
        const footprint = computeFootprint(item);
        if (overlaps(shellBankBounds, footprint) || overlaps(channel, footprint)) {
            return false;
        }
    }
    return true;
}
