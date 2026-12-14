import type { FjordWorld, GroundPoint } from '../world/fjord-world.ts';
import { computeFootprint, overlaps } from '../world/footprint.ts';
import { baseLevel, type Terrain, type TerrainMaterial } from './landscapes.ts';
import { mappedSurface } from './world-map.ts';
export interface Cell extends GroundPoint {
    readonly y: number;
}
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
export function chunkKey(x: number, z: number) {
    return Math.floor(x / 16) + ',' + Math.floor(z / 16);
}
export function inside(world: Terrain, x: number, z: number) {
    return x >= -world.size / 2 && z >= -world.size / 2 && x < world.size / 2 && z < world.size / 2;
}
export function protectedCell(x: number, z: number) {
    return x >= -1 && x < 1 && z >= 9 && z < 11;
}
export function validateTerrain(world: Terrain) {
    for (const key of Object.keys(world.edits)) {
        const [x, y, z] = key.split(',').map(Number);
        if (!inside(world, x, z) || y < -256 || y >= 256 || protectedCell(x, z) || key !== [x, y, z].join(',')) {
            return 'Terrain edit outside the editable world.';
        }
    }
    return '';
}
export function terrainCell(world: Terrain, { x, y, z }: Cell): TerrainMaterial {
    if (!inside(world, x, z) || y < -256 || y >= 256) {
        return 'Air';
    }
    const edit = world.edits[x + ',' + y + ',' + z];
    if (edit) {
        return edit;
    }
    const level = baseLevel(world, x, z);
    if (world.landscape === 'Sky Islands' && y < level - 6) {
        return 'Air';
    }
    if (y >= level) {
        return y < 0 && world.landscape !== 'Sky Islands' ? 'Water' : 'Air';
    }
    if (y < level - 1) {
        return 'Rock';
    }
    if (world.generation) {
        const painted = mappedSurface(world, x, z);
        if (painted) {
            return painted;
        }
        if (level < 0 || world.generation.climate === 'Dry') {
            return 'Sand';
        }
        if (world.generation.climate === 'Polar') {
            return 'Snow';
        }
        return level > 18 ? 'Snow' : 'Grass';
    }
    if (world.landscape === 'Snowlands' || level > 18) {
        return 'Snow';
    }
    return level < 0 ? 'Sand' : 'Grass';
}
const editsByColumn = new WeakMap<Terrain, Map<string, number[]>>();
export function columnEdits(world: Terrain, x: number, z: number) {
    let columns = editsByColumn.get(world);
    if (!columns) {
        columns = new Map();
        for (const key of Object.keys(world.edits)) {
            const [x, y, z] = key.split(',');
            const column = x + ',' + z;
            if (!columns.has(column)) {
                columns.set(column, []);
            }
            columns.get(column)!.push(Number(y));
        }
        editsByColumn.set(world, columns);
    }
    return columns.get(x + ',' + z) ?? [];
}
function supports(material: TerrainMaterial, diving: boolean) {
    return material !== 'Air' && !(diving && material === 'Water');
}
export function groundLevel(world: Terrain, point: GroundPoint, diving = false) {
    const x = Math.floor(point.x), z = Math.floor(point.z);
    if (!inside(world, x, z)) {
        return -256;
    }
    let level = Math.max(baseLevel(world, x, z), world.landscape === 'Sky Islands' ? -256 : 0);
    for (const y of columnEdits(world, x, z)) {
        level = Math.max(level, y + 1);
    }
    while (level > -256 && !supports(terrainCell(world, { x, y: level - 1, z }), diving)) {
        level--;
    }
    return level;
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

interface SupportAtInput {
    readonly world: Terrain;
    readonly point: GroundPoint;
    readonly feet: number;
    readonly diving?: boolean;
}
export function supportAt({ world, point, feet, diving = false }: SupportAtInput) {
    const x = Math.floor(point.x), z = Math.floor(point.z);
    if (!inside(world, x, z)) {
        return;
    }
    const solid = (y: number) => supports(terrainCell(world, { x, y, z }), diving);
    let floor = Math.floor(feet);
    if (solid(floor)) {
        floor++;
    }
    if (solid(floor) || solid(floor + 1)) {
        return;
    }
    while (floor > -256 && !solid(floor - 1)) {
        floor--;
    }
    if (floor > -256) {
        return floor;
    }
}
