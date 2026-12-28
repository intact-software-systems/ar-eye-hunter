import { createTerrain, type TerrainMaterial } from '../../terrain/landscapes.ts';
import { reefWalls } from './reef-walls.ts';

export function lagoon(deep = false) {
    const edits: Record<string, TerrainMaterial> = {};
    for (let z = -7; z < 7; z++) {
        for (let x = -6; x < 6; x++) {
            const edge = Math.min(z + 8, 7 - z, 6 - x, x + 7);
            const depth = deep ? Math.min(8, edge * 3) : Math.min(3, edge);
            edits[[x, -depth - 1, z].join(',')] = (z % 3 === 0 && Math.abs(x) < 2) ? 'Snow' : 'Sand';
            for (let y = -depth; y < 0; y++) {
                edits[[x, y, z].join(',')] = 'Water';
            }
        }
    }
    for (let z = -11; z <= -8; z++) {
        for (let x = -6; x < 6; x++) {
            edits[[x, -1, z].join(',')] = 'Sand';
            const height = Math.abs(x + .5);
            if (height > 1 && z < -8) {
                for (let y = 0; y < height + (z === -10 ? 2 : 0); y++) {
                    edits[[x, y, z].join(',')] = y + 1 >= height ? 'Leaves' : 'Rock';
                }
            }
        }
    }
    if (deep) {
        reefWalls(edits);
    }
    return { ...createTerrain('Highlands', 256, 77), edits };
}
