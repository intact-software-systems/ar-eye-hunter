import { setAbility } from '../../abilities/ability.ts';
import {
    AREA,
    createSketch,
    GRID_SIZE,
    type Sketch
} from '../../drawing/extrusion.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';
import {
    computeGable,
    cottageWindow,
    door,
    wall
} from './cottage.ts';
import type { VillagePart } from './village-part.ts';
import { computeWaterwheel, createPaddleWheel } from './waterwheel.ts';
import {
    bench,
    brickCourses,
    chimney,
    flowerBeds,
    garden,
    lamp,
    lanternSlices,
    paving,
    seatSlices
} from './yard.ts';

export function createVillageDrawing(world: FjordWorld, part: VillagePart): WorldObject {
    const sketch = computeVillageSketch(part);
    const item: WorldObject = {
        ...createObject({ ...world, sketch }, part, { x: 0, z: 6 }),
        villagePart: part,
        name: part,
        solid: part !== 'Path' && part !== 'Arch'
    };
    switch (part) {
        case 'Door':
            return setAbility(item, 'Open and close', true);
        case 'Lamp':
            return setAbility(item, 'Light up', true);
        case 'Waterwheel':
            return { ...item, parts: [createPaddleWheel(sketch.grid, item.light)] };
        default:
            return item;
    }
}

function computeVillageSketch(part: VillagePart): Sketch {
    switch (part) {
        case 'Arch':
            return extrude(
                Array.from({ length: 32 }, (_, row) =>
                    row < 3
                        ? 'D'.repeat(30)
                        : 'EEE' + '4'.repeat(Math.max(0, 9 - row)) + ' '.repeat(24 - 2 * Math.max(0, 9 - row)) +
                            '4'.repeat(Math.max(0, 9 - row)) + 'EEE'),
                5
            );
        case 'Turret':
            return extrude([
                'CCC   CCC   CCC',
                'CCC   CCC   CCC',
                'DDDDDDDDDDDDDDD',
                ...Array(22).fill('CCDDCCCCCCCDDCC')
            ], 15);
        case 'Balcony':
            return extrude([
                '44444444444444444444444',
                ...Array(7).fill('BB  BB  BB  BB  BB   BB'),
                'BBBBBBBBBBBBBBBBBBBBBBB'
            ], 12);
        case 'Wall':
            return extrude(wall, 4);
        case 'Window':
            return extrude(cottageWindow, 4);
        case 'Door':
            return extrude(door, 4);
        case 'Roof':
            return extrude(computeGable(), 16);
        case 'Chimney':
            return extrude(chimney, 8, brickCourses);
        case 'Seat':
            return extrude(bench, 8, seatSlices);
        case 'Lamp':
            return extrude(lamp, 8, lanternSlices);
        case 'Garden':
            return extrude(garden, 12, flowerBeds);
        case 'Path':
            return extrude([paving[0]], 16, paving.map((row) => [row]));
        case 'Waterwheel': {
            const { wheel, stand } = computeWaterwheel();
            return extrude(wheel, 9, [stand, stand, stand]);
        }
    }
}

export function extrude(rows: readonly string[], depth: number, slices: readonly string[][] = []): Sketch {
    const grid = toGrid(rows);
    const overrides: Record<number, number> = {};
    for (const [z, slice] of slices.entries()) {
        for (const [cell, ink] of toGrid(slice).entries()) {
            if (ink !== grid[cell]) {
                overrides[z * AREA + cell] = ink;
            }
        }
    }
    return { ...createSketch(), grid, depth, overrides };
}

function toGrid(rows: readonly string[]) {
    const grid: number[] = Array(AREA).fill(0);
    const top = Math.floor((GRID_SIZE - rows.length) / 2);
    for (const [y, row] of rows.entries()) {
        const left = Math.floor((GRID_SIZE - row.length) / 2);
        for (let x = 0; x < row.length; x++) {
            grid[(top + y) * GRID_SIZE + left + x] = ' 123456789ABCDEFG'.indexOf(row[x]);
        }
    }
    return grid;
}
