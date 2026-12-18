import { computeVolume, GRID_SIZE, type Sketch } from '../../drawing/extrusion.ts';
import { starter } from '../../drawing/guide/starters.ts';
import { createObject, type FjordWorld } from '../../world/fjord-world.ts';
import { computeFootprint, overlaps } from '../../world/geometry/footprint.ts';
import type { Terrain, TerrainMaterial } from '../landscapes.ts';
import { groundLevel, inside, protectedCell, terrainCell, type Cell } from '../voxel-world.ts';

export interface Room {
    readonly width: number;
    readonly door: number;
    readonly offset: number;
    readonly windows: boolean;
    readonly bed: boolean;
    readonly furniture: string;
    readonly drawing: string;
}
export const defaultRoom: Room = {
    width: 8,
    door: 2,
    offset: 0,
    windows: true,
    bed: false,
    furniture: '',
    drawing: ''
};
interface RoomPlan {
    readonly world: FjordWorld;
    readonly issue: string;
    readonly front: TerrainMaterial[][];
}
const timber = ['Wood', 'Sand', 'Rock', 'Snow', 'Leaves'] as const;
function facade(sketch: Sketch, room: Room) {
    const { minX, maxX, minRow, maxRow } = computeVolume(sketch);
    const { width, door, offset } = room;
    const height = Math.round(width * .75);
    return Array.from({ length: height }, (_, y) =>
        Array.from({ length: width }, (_, x): TerrainMaterial => {
            if (
                y < 3 && x >= width / 2 + offset - Math.floor(door / 2) && x < width / 2 + offset + Math.ceil(door / 2)
            ) {
                return 'Air';
            }
            if (y === 3 && Math.abs(x - width / 2 - offset) <= door / 2) {
                return 'Wood';
            }
            const row = maxRow - Math.floor((y + .5) * (maxRow - minRow + 1) / height);
            const col = minX + Math.floor((x + .5) * (maxX - minX + 1) / width);
            const ink = sketch.grid[row * GRID_SIZE + col];
            if (!ink) {
                return 'Air';
            }
            return timber[(ink - 1) % timber.length];
        }));
}
function plotIssue(terrain: Terrain, site: Cell) {
    const { x, y, z } = site;
    if (!inside(terrain, x, z) || protectedCell(x, z) || y > 231 || y < -250) {
        return 'Move the plot away from the spawn or map edge.';
    }
    if (groundLevel(terrain, site) !== y || terrainCell(terrain, { ...site, y: y - 1 }) === 'Water') {
        return 'Choose level dry ground.';
    }
    return '';
}
function walls(room: Room, front: TerrainMaterial[][], site: Cell) {
    const edits: Record<string, TerrainMaterial> = {};
    const height = front.length;
    for (let i = 0; i < room.width; i++) {
        const x = site.x + i - room.width / 2;
        for (let depth = 0; depth <= 6; depth++) {
            const z = site.z - depth;
            edits[[x, site.y - 1, z].join(',')] = 'Wood';
            for (let y = 0; y < height; y++) {
                const side = i === 0 || i === room.width - 1;
                const window = room.windows && depth === 3 && (y === 1 || y === 2);
                const wall = side && !window;
                const eaves = y === height - 1 && (depth === 1 || depth === 5);
                const material = depth === 0 ? front[y][i] : depth === 6 || wall || eaves ? 'Wood' : 'Air';
                if (material !== 'Air') {
                    edits[[x, site.y + y, z].join(',')] = material;
                }
            }
        }
    }
    return edits;
}
function furnish(world: FjordWorld, room: Room, site: Cell) {
    const sketch = world.objects.find((item) => item.id === room.furniture)?.sketch ??
        starter(['WWWWWWWWWWWW', 'BBBBBBBBBBBB', 'NN        NN']);
    const point = { x: site.x - room.width / 2 + 3, z: site.z - 4 };
    let id = 'bed';
    for (let i = 1; world.objects.some((item) => item.id === id); i++) {
        id = 'bed-' + i;
    }
    const bed = { ...createObject({ ...world, sketch }, id, point), name: 'Bed', solid: false, scale: .5 };
    return { ...world, objects: [...world.objects, bed] };
}
export function roomPlan(world: FjordWorld, center: Cell, room: Room): RoomPlan {
    const terrain = world.terrain;
    const sketch = world.objects.find((item) => item.id === room.drawing)?.sketch ?? world.sketch;
    const front = facade(sketch, room);
    if (!sketch.grid.some(Boolean) || !terrain) {
        return { issue: 'Draw the front of a house first.', world, front };
    }
    const site = { ...center, y: groundLevel(terrain, center) };
    const plot = { x: site.x, z: site.z - 2.5, width: room.width, depth: 8, yaw: 0 };
    if (
        world.objects.some((item) => overlaps(computeFootprint(item), plot)) ||
        (world.game && overlaps({ ...world.game.spawn, width: 2, depth: 2, yaw: 0 }, plot))
    ) {
        return { issue: 'Move clear of other drawings and the game start.', world, front };
    }
    for (let i = -room.width / 2; i < room.width / 2; i++) {
        for (let depth = -1; depth <= 6; depth++) {
            const issue = plotIssue(terrain, { x: center.x + i, y: site.y, z: center.z - depth });
            if (issue) {
                return { issue, world, front };
            }
        }
    }
    const edits = walls(room, front, site);
    const next = { ...world, terrain: { ...terrain, edits: { ...terrain.edits, ...edits } } };
    return { world: room.bed ? furnish(next, room, site) : next, front, issue: '' };
}
