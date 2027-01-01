import { expect, it } from 'vitest';

import {
    adjacentCell,
    computeVolume,
    createSketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { applySpatialMagic } from '../../../../apps/fjordfall/src/drawing/sculpt/space/apply-spatial-magic.ts';
import { createSpaceDrawing } from '../../../../apps/fjordfall/src/drawing/sculpt/space/space-guide.ts';
import { drawSpatialStroke } from '../../../../apps/fjordfall/src/drawing/sculpt/space/spatial-stroke.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const sketch = createSketch();
const centre = 32 * 64 + 32;
const grid = sketch.grid.map((_, i) => Math.abs(i % 64 - 32) <= 4 && Math.abs(Math.floor(i / 64) - 32) <= 4 ? 4 : 0);
const item = { ...createObject(createWorld('fjord'), 'Tile', { x: 0, z: 0 }), sketch: { ...sketch, grid } };
const front = centre + 5 * 4096;
const corner = front - 4 * 64 - 4;

function cellsOf(result: WorldObject | string) {
    if (typeof result === 'string') {
        throw Error(result);
    }
    return computeVolume(result.sketch).cells;
}

it('softens corners and dents, rounds a wider rim or raises a sharp ridge while retaining painted relief', () => {
    const overrides = { [front]: 0, [front + 2]: 6 };
    const drawing = createSpaceDrawing({ ...item, sketch: { ...item.sketch, overrides } }, undefined);
    const smooth = cellsOf(applySpatialMagic(drawing, 'Smooth'));
    const round = cellsOf(applySpatialMagic(drawing, 'Round'));
    const sharp = cellsOf(applySpatialMagic(drawing, 'Sharpen'));
    expect(smooth[front]).toBe(4);
    expect(smooth[corner]).toBe(0);
    expect(smooth[front + 4]).toBe(4);
    expect(round[front + 4]).toBe(0);
    expect(round[front + 4 - 2 * 4096]).toBe(4);
    expect(sharp[corner + 4096]).toBe(4);
    for (const cells of [smooth, round, sharp]) {
        expect(cells[front + 2]).toBe(6);
        expect(cells[centre + 2 * 4096]).toBe(4);
    }
    expect(drawing.volume.cells[corner]).toBe(4);
    expect(drawing.volume.cells[front]).toBe(0);
});

it('mirrors added material without repainting existing blocks and reports a symmetric result', () => {
    const overrides = { [front + 3]: 6, [front - 3]: 2, [front + 1 + 4096]: 5 };
    const drawing = createSpaceDrawing({
        ...item,
        sketch: {
            ...item.sketch,
            depth: 7,
            overrides: {
                ...overrides,
                [front - 1 + 4096]: 0
            }
        }
    }, undefined);
    const result = applySpatialMagic(drawing, 'Symmetry');
    const cells = cellsOf(result);
    expect(cells[front + 3]).toBe(6);
    expect(cells[front - 3]).toBe(2);
    expect(cells[front - 1 + 4096]).toBe(5);
    expect(applySpatialMagic(createSpaceDrawing(item, undefined), 'Symmetry')).toMatch(/already/i);
});

it('keeps a curled pull joined and coloured through each change', () => {
    const tip = front + 10 - 9 * 64;
    const body = centre + 2 * 4096;
    const pulled = drawSpatialStroke({
        item,
        tool: 'Pull',
        shape: 'Curl',
        address: front * 6 + 5,
        points: [front, front + 16, front + 16 - 9 * 64, tip]
    }, createSpaceDrawing(item, undefined).protectedBlock);
    if (typeof pulled === 'string') {
        throw Error(pulled);
    }
    const drawing = createSpaceDrawing(pulled, undefined);
    for (const action of ['Smooth', 'Round', 'Sharpen', 'Symmetry'] as const) {
        const cells = cellsOf(applySpatialMagic(drawing, action));
        expect(cells[tip]).toBe(4);
        expect(cells[body]).toBe(4);
        const reached = new Set([body]);
        for (const block of reached) {
            for (let face = 0; face < 6; face++) {
                const neighbour = adjacentCell(block, face);
                if (cells[neighbour]) {
                    reached.add(neighbour);
                }
            }
        }
        expect(reached.has(tip), action).toBe(true);
        expect(cells.some((ink, i) => ink !== drawing.volume.cells[i])).toBe(true);
    }
});

it('keeps locked material and exposed paint intact', () => {
    const drawing = createSpaceDrawing(item, undefined);
    const locked = { ...drawing, protectedBlock: () => 'Locked' };
    expect(applySpatialMagic(locked, 'Round')).toMatch(/lock/i);
    expect(applySpatialMagic(locked, 'Sharpen')).toMatch(/lock/i);
    const sketch = { ...item.sketch, faceInks: { [corner * 6 + 5]: 2 } };
    const painted = createSpaceDrawing({ ...item, sketch }, undefined);
    for (const action of ['Round', 'Sharpen'] as const) {
        const result = applySpatialMagic(painted, action);
        if (typeof result === 'string') {
            expect(result).toMatch(/paint/i);
        }
        else {
            expect(result.sketch.faceInks).toEqual(sketch.faceInks);
            expect(cellsOf(result)[corner]).toBe(4);
            expect(cellsOf(result)[corner + 4096]).toBeFalsy();
        }
    }
});

it('keeps a face connection when neighbouring runs overlap by two layers', () => {
    const overrides = { [centre]: 4, [centre + 4096]: 4, [centre + 8192]: 4, [centre + 1 + 4096]: 4, [centre + 1 + 8192]: 4, [centre + 1 + 12288]: 4 };
    const drawing = createSpaceDrawing({ ...item, sketch: { ...sketch, overrides } }, undefined);
    for (const action of ['Smooth', 'Round'] as const) {
        const cells = cellsOf(applySpatialMagic(drawing, action));
        expect([centre + 4096, centre + 8192].some((i) => cells[i] && cells[i + 1])).toBe(true);
    }
});
