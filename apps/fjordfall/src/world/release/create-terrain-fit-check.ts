import type { Terrain } from '../../terrain/landscapes.ts';
import { groundLevel, terrainCell } from '../../terrain/voxel-world.ts';
import { projectedRadius, type Footprint } from '../geometry/footprint.ts';
import type { Surface } from './find-spot.ts';

interface TerrainColumn {
    readonly level: number;
    readonly matches: boolean;
}

export function createTerrainFitCheck(terrain: Terrain, surface: Surface) {
    const columns = new Map<number, TerrainColumn>();
    function column(x: number, z: number) {
        const id = (x + terrain.size / 2) * terrain.size + z;
        const cached = columns.get(id);
        if (cached) {
            return cached;
        }
        const level = groundLevel(terrain, { x, z });
        const material = terrainCell(terrain, { x, z, y: level - 1 });
        const matches = surface === 'Air' ||
            (surface === 'Land'
                ? material !== 'Water' && material !== 'Leaves' && material !== 'Road'
                : material === surface);
        const result = { level, matches };
        columns.set(id, result);
        return result;
    }

    return function fitsTerrain (box: Footprint) {
        const dx = projectedRadius(box, 0);
        const dz = projectedRadius(box, Math.PI / 2);
        if (Math.abs(box.x) + dx > terrain.size / 2 || Math.abs(box.z) + dz > terrain.size / 2) {
            return false;
        }
        const base = column(Math.floor(box.x), Math.floor(box.z)).level;
        for (let x = Math.floor(box.x - dx + 1e-8); x < box.x + dx - 1e-8; x++) {
            for (let z = Math.floor(box.z - dz + 1e-8); z < box.z + dz - 1e-8; z++) {
                const cell = column(x, z);
                if (
                    !cell.matches || cell.level <= -256 ||
                    (surface === 'Air' ? cell.level >= base + 4 : cell.level !== base)
                ) {
                    return false;
                }
            }
        }
        return true;
    };
}
