import type { FjordWorld } from '../world/fjord-world.ts';
import { computeFootprint, overlaps } from '../world/geometry/footprint.ts';
import { type Terrain, type TerrainMaterial } from './landscapes.ts';
import { groundLevel, inside, protectedCell, type Cell } from './voxel-world.ts';

export const modes = [
    'Raise',
    'Lower',
    'Flatten',
    'Paint',
    'Dig',
    'Place',
    'Tree',
    'Boulder',
    'Lake',
    'River'
] as const;
export interface Brush {
    readonly mode: typeof modes[number];
    readonly radius: number;
    readonly material: TerrainMaterial;
}
export function touchesCreation(world: FjordWorld, brush: { center: Cell; radius: number; }) {
    const protectedAreas = world.objects.map((item) => computeFootprint(item));
    if (world.game) {
        protectedAreas.push({ ...world.game.spawn, width: 2, depth: 2, yaw: 0 });
    }
    const { center, radius } = brush;
    for (let x = -radius; x <= radius; x++) {
        for (let z = -radius; z <= radius; z++) {
            if (x * x + z * z > radius * radius) {
                continue;
            }
            const column = { x: center.x + x + .5, z: center.z + z + .5, width: 1, depth: 1, yaw: 0 };
            if (protectedAreas.some((area) => overlaps(area, column))) {
                return true;
            }
        }
    }
    return false;
}
export function editTerrain(world: Terrain, center: Cell, brush: Brush): Terrain {
    const edits = { ...world.edits };
    function put(x: number, z: number) {
        if (!inside(world, x, z) || protectedCell(x, z)) {
            return;
        }
        const level = groundLevel(world, { x, z });
        function set(y: number, material: TerrainMaterial) {
            if (y >= -256 && y < 256) {
                edits[x + ',' + y + ',' + z] = material;
            }
        }
        switch (brush.mode) {
            case 'Raise':
                set(level, brush.material);
                break;
            case 'Lower':
                set(level - 1, 'Air');
                break;
            case 'Paint':
                set(level - 1, brush.material);
                break;
            case 'Place':
                set(center.y, brush.material);
                break;
            case 'Dig':
                set(center.y, 'Air');
                break;
            case 'Tree':
                for (let i = 0; i < 5; i++) {
                    set(level + i, i < 3 ? 'Wood' : 'Leaves');
                }
                break;
            case 'Boulder':
                set(level, 'Rock');
                set(level + 1, 'Rock');
                break;
            case 'Lake':
            case 'River':
                set(level - 1, 'Water');
                set(level - 2, 'Water');
                break;
            case 'Flatten':
                for (let i = Math.min(level, center.y); i < Math.max(level, center.y); i++) {
                    set(i, i >= center.y ? 'Air' : brush.material);
                }
        }
    }
    const r = brush.radius;
    for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
            if (dx * dx + dz * dz <= r * r) {
                put(center.x + dx, center.z + dz);
            }
        }
    }
    return { ...world, edits };
}
