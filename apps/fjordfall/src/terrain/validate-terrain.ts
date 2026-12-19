import type { Terrain } from './landscapes.ts';
import { inside, protectedCell } from './voxel-world.ts';

export function validateTerrain(world: Terrain) {
    for (const key of Object.keys(world.edits)) {
        const [x, y, z] = key.split(',').map(Number);
        if (!inside(world, x, z) || y < -256 || y >= 256 || protectedCell(x, z) || key !== [x, y, z].join(',')) {
            return 'Terrain edit outside the editable world.';
        }
    }
    return '';
}
