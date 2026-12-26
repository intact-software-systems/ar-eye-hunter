import {
    AREA,
    BLOCK_SIZE,
    computeVolume,
    GRID_SIZE
} from '../../drawing/extrusion.ts';
import { terrainCell } from '../../terrain/voxel-world.ts';
import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import {
    computeFootprint,
    overlaps,
    projectedRadius,
    type Footprint
} from '../../world/geometry/footprint.ts';

export const crossingRadius = .4;

export function levelSurface(deck: WorldObject, lane: number, volume: ReturnType<typeof computeVolume>) {
    if (deck.villageUse && deck.villageUse !== 'Crossing') {
        return;
    }
    if (
        !deck.solid || deck.abilities?.enabled.includes('Spin') || deck.height ||
        deck.parts?.some((part) => part.hidden || part.clip)
    ) {
        return;
    }
    const box = computeFootprint(deck, volume);
    const unit = BLOCK_SIZE * (deck.scale ?? 1);
    const top = (volume.maxRow - volume.minRow + 1) * unit;
    if (
        top > .3 || Math.abs(box.z - 1) + 1 > projectedRadius(box, Math.PI / 2) + 1e-6 ||
        Math.abs(box.x - lane) + crossingRadius > projectedRadius(box, 0) + 1e-6
    ) {
        return;
    }
    const corridor = { x: lane, z: 1, width: crossingRadius * 2, depth: 2, yaw: 0 };
    const sin = Math.sin(box.yaw), cos = Math.cos(box.yaw);
    // Check every block under the swept footprint, including partial blocks at each edge.
    for (let z = volume.minZ; z <= volume.maxZ; z++) {
        for (let x = volume.minX; x <= volume.maxX; x++) {
            const block = z * AREA + volume.minRow * GRID_SIZE + x;
            if (volume.cells[block]) {
                continue;
            }
            const dx = (x - (volume.minX + volume.maxX) / 2) * unit;
            const dz = (z - (volume.minZ + volume.maxZ) / 2) * unit;
            if (
                overlaps(corridor, {
                    x: box.x + cos * dx + sin * dz,
                    z: box.z + cos * dz - sin * dx,
                    yaw: 0,
                    width: unit,
                    depth: unit
                })
            ) {
                return;
            }
        }
    }
    return top;
}

export function clearBank(world: FjordWorld, bank: Footprint, deck: WorldObject) {
    if (!world.terrain) {
        return false;
    }
    for (let x = Math.floor(bank.x - bank.width / 2); x < bank.x + bank.width / 2; x++) {
        for (let z = Math.floor(bank.z - bank.depth / 2); z < bank.z + bank.depth / 2; z++) {
            const cell = terrainCell(world.terrain, { x, z, y: -1 });
            if (cell === 'Water' || cell === 'Air' || terrainCell(world.terrain, { x, z, y: 0 }) !== 'Air') {
                return false;
            }
        }
    }
    return !world.objects.some((item) =>
        item !== deck && item.solid && (item.height ?? 0) <= 1 && overlaps(bank, computeFootprint(item))
    );
}
