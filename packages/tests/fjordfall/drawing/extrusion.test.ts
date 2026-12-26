import { expect, it } from 'vitest';

import { computeStroke } from '../../../../apps/fjordfall/src/drawing/board/stroke.ts';
import { computeVolume, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { computeOutlineOptions, toOutlineSketch } from '../../../../apps/fjordfall/src/drawing/forms/outline-options.ts';
import {
    computeRoundDepth,
    resolveFillInk,
    type OutlineChoice
} from '../../../../apps/fjordfall/src/drawing/forms/outline-volume.ts';
import { computeOutlineRegions, type OutlineRegion } from '../../../../apps/fjordfall/src/drawing/outline-regions.ts';
import { computeThickness, computeThicknessSelection } from '../../../../apps/fjordfall/src/drawing/thickness-selection.ts';
import {
    composeDrawing,
    drawingLayer,
    type Drawing
} from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';

function previewSketch(drawing: Drawing, regions: readonly OutlineRegion[], choice: OutlineChoice) {
    const options = computeOutlineOptions(drawing, regions, choice);
    return toOutlineSketch(options.find(({ profile }) => profile === choice.profile)!);
}

it('preserves holes, islands and hidden removals when depth changes', () => {
    const sketch = createSketch();
    const grid = computeStroke(sketch.grid, { tool: 'Rectangle', ink: 1, points: [0, 130] });
    const ring = { ...sketch, grid, depth: 2 };
    expect(computeVolume(ring).count).toBe(16);
    const carved = { ...ring, overrides: { 4096: 0 } };
    expect(computeVolume({ ...carved, depth: 1 })).toMatchObject({ count: 8, hidden: 1 });
    expect(computeVolume(carved)).toMatchObject({ count: 15, hidden: 0 });
    expect(computeVolume({ ...carved, grid: computeStroke(grid, { tool: 'Pencil', ink: 2, points: [4095] }) }).count).toBe(17);
});

it('inflates a striped fish without losing its eye, one-pixel tail or detached dot', () => {
    const sketch = createSketch();
    const grid = computeStroke(sketch.grid, { tool: 'Ellipse', points: [520, 2096], ink: 4 });
    const centre = 20 * 64 + 28;
    const eye = centre - 10;
    grid[eye] = 14;
    grid[0] = 4;
    grid.fill(4, centre + 21, centre + 28);
    for (let row = 15; row <= 24; row++) {
        grid[row * 64 + 36] = 6;
    }
    const source = { ...sketch, grid };
    const original = structuredClone(source);
    const regions = computeOutlineRegions(source);
    expect(regions).toHaveLength(1);
    const ink = resolveFillInk(source);
    expect([0, 4, 6, 14]).not.toContain(ink);
    const blocky = previewSketch(source, regions, { profile: 'Blocky', ink, open: [] });
    expect(computeVolume(blocky).cells[centre]).toBe(0);
    const solid = previewSketch(source, regions, { profile: 'Solid', ink, open: [] });
    const soft = previewSketch(source, regions, { profile: 'Soft', ink, open: [] });
    const solidCells = computeVolume(solid).cells;
    const { cells } = computeVolume(soft);
    for (let z = 0; z < 6; z++) {
        expect(solidCells[z * 4096 + centre]).toBe(ink);
        expect(solidCells[z * 4096 + centre + 27]).toBe(4);
        expect(cells[z * 4096 + centre]).toBe(ink);
        expect(cells[z * 4096 + eye]).toBe(14);
        expect(cells[z * 4096 + centre + 8]).toBe(6);
    }
    expect(cells[centre + 27]).toBe(0);
    expect(cells[2 * 4096]).toBe(4);
    expect([...cells.slice(2 * 4096 + centre + 20, 2 * 4096 + centre + 28)]).toEqual(Array(8).fill(4));
    expect(cells[1]).toBe(0);
    expect(source).toEqual(original);
});

it('keeps an offset outline and its fill together, preserving front and back detail', () => {
    const grid = computeStroke(createSketch().grid, { tool: 'Rectangle', ink: 4, points: [0, 520] });
    grid[260] = 4;
    const eye = Array<number>(4096).fill(0);
    eye[260] = 9;
    const layers = [
        { ...drawingLayer('frame', 1), direction: 'Back' as const, offset: 3, depth: 5, grid },
        { ...drawingLayer('eye', 2), depth: 1, grid: eye },
        { ...drawingLayer('hidden', 3), visible: false, depth: 16, grid: Array(4096).fill(8) }
    ];
    const drawing = composeDrawing(layers);
    const before = structuredClone(drawing);
    const regions = computeOutlineRegions(drawing);
    for (const profile of ['Solid', 'Soft'] as const) {
        const sketch = previewSketch(drawing, regions, { profile, open: [], ink: 7 });
        expect(sketch.depth).toBe(8);
        const { cells } = computeVolume(sketch);
        expect(Array.from({ length: 8 }, (_, z) => cells[z * 4096 + 259])).toEqual([0, 0, 0, 7, 7, 7, 7, 7]);
        expect(cells[7 * 4096 + 260]).toBe(9);
        expect(cells[3 * 4096 + 260]).toBe(4);
        expect(cells[260]).toBe(0);
        expect(cells[5 * 4096]).toBe(4);
    }
    expect(drawing).toEqual(before);
});

it('keeps the centre plane of open strokes at every depth, including a single detached pixel', () => {
    const grid = createSketch().grid.slice();
    grid.fill(3, 0, 8);
    grid[4095] = 9;
    for (let depth = 1; depth <= 16; depth++) {
        const drawing = { ...createSketch(), depth, grid };
        const regions = computeOutlineRegions(drawing);
        expect(regions).toEqual([]);
        const soft = previewSketch(drawing, regions, { profile: 'Soft', ink: 2, open: [] });
        const { cells } = computeVolume(soft);
        expect(cells.length).toBe(4096 * depth);
        const middle = Math.floor(depth / 2) * 4096;
        expect([...cells.slice(middle, middle + 4096)]).toEqual(grid);
    }
});

it.each(['Front', 'Back'] as const)('keeps a thin %s fin attached without thickening it', (direction) => {
    const grid = computeStroke(createSketch().grid, { tool: 'Rectangle', ink: 4, points: [0, 520] });
    const fin = Array<number>(4096).fill(0);
    fin.fill(8, 265, 267);
    const drawing = composeDrawing([
        { ...drawingLayer('body', 1), grid },
        { ...drawingLayer('fin', 2), direction, depth: 1, grid: fin }
    ]);
    const regions = computeOutlineRegions(drawing);
    const contact = direction === 'Front' ? 5 : 0;
    const thin = computeThickness(drawing.grid, undefined, { pixels: [264, 265], thickness: 'Thin' });
    for (const thickness of [undefined, thin]) {
        const soft = previewSketch(drawing, regions, { profile: 'Soft', open: [], ink: 7, thickness });
        const { cells } = computeVolume(soft);
        expect(cells[contact * 4096 + 264]).toBe(4);
        for (let z = 0; z < 6; z++) {
            expect(cells[z * 4096 + 265]).toBe(z === contact ? 8 : 0);
        }
        expect(cells[(5 - contact) * 4096 + 264]).toBe(0);
    }
});

it('preserves both contacts of separate fins sharing a pixel and leaves the gap empty', () => {
    const grid = computeStroke(createSketch().grid, { tool: 'Rectangle', ink: 4, points: [0, 520] });
    const front = Array<number>(4096).fill(0);
    const back = Array<number>(4096).fill(0);
    front[265] = 8;
    back[265] = 9;
    const drawing = composeDrawing([
        { ...drawingLayer('body', 1), grid },
        { ...drawingLayer('front', 2), depth: 1, grid: front },
        { ...drawingLayer('back', 3), direction: 'Back', depth: 1, grid: back }
    ]);
    const soft = previewSketch(drawing, computeOutlineRegions(drawing), { profile: 'Soft', open: [], ink: 7 });
    const { cells } = computeVolume(soft);
    expect(Array.from({ length: 6 }, (_, z) => cells[z * 4096 + 265])).toEqual([9, 0, 0, 0, 0, 8]);
    expect(Array.from({ length: 6 }, (_, z) => cells[z * 4096 + 264])).toEqual([4, 4, 4, 4, 4, 4]);
});

function occupiedDepth(cells: Uint8Array, pixel: number) {
    let depth = 0;
    for (let i = pixel; i < cells.length; i += 4096) {
        if (cells[i]) {
            depth++;
        }
    }
    return depth;
}

it('rounds an outline and a filled circle toward the same ellipse at the requested depth', () => {
    const sketch = createSketch();
    const grid = computeStroke(sketch.grid, { tool: 'Ellipse', points: [20 * 64 + 20, 44 * 64 + 44], ink: 4 });
    const centre = 32 * 64 + 32;
    const filled = computeStroke(grid, { tool: 'Fill', points: [centre], ink: 4 });
    for (const depth of [6, 16]) {
        for (const drawing of [{ ...sketch, grid }, { ...sketch, grid: filled }]) {
            const regions = computeOutlineRegions(drawing);
            const soft = previewSketch(drawing, regions, { profile: 'Soft', ink: 4, open: [], depth });
            expect(soft.depth).toBe(depth);
            const { cells } = computeVolume(soft);
            expect(occupiedDepth(cells, centre + 8)).toBeLessThan(depth);
            for (let x = 0; x <= 12; x++) {
                const radius = depth / 2 * Math.sqrt(1 - (x / 12.5) ** 2);
                const actual = occupiedDepth(cells, centre + x);
                expect(Math.abs(actual / 2 - radius)).toBeLessThanOrEqual(1);
                expect(occupiedDepth(cells, centre - 64 * x)).toBe(actual);
            }
        }
    }
});

it('tapers a long dragon tail and keeps both feet joined to its broad torso', () => {
    const sketch = createSketch();
    const grid = computeStroke(sketch.grid, { tool: 'Ellipse', points: [20 * 64 + 4, 44 * 64 + 34], ink: 4 });
    const middle = 32 * 64;
    for (let x = 30; x <= 60; x++) {
        const radius = Math.floor((60 - x) / 4);
        for (let y = -radius; y <= radius; y++) {
            grid[middle + x + y * 64] = 7;
        }
    }
    for (const x of [11, 23]) {
        for (let y = 41; y < 53; y++) {
            grid.fill(5, y * 64 + x, y * 64 + x + 4);
        }
    }
    const drawing = { ...sketch, grid, depth: 16 };
    const soft = previewSketch(drawing, computeOutlineRegions(drawing), { profile: 'Soft', ink: 4, open: [] });
    const { cells } = computeVolume(soft);
    const torso = occupiedDepth(cells, middle + 19);
    const shoulder = occupiedDepth(cells, middle + 29);
    const tail = occupiedDepth(cells, middle + 41);
    const tip = occupiedDepth(cells, middle + 60);
    expect(torso).toBe(16);
    expect(shoulder).toBeLessThan(torso);
    expect(tail).toBeLessThan(shoulder);
    expect(tip).toBeLessThan(tail);
    const centre = cells.slice(8 * 4096, 9 * 4096);
    expect(centre.slice(middle + 11, middle + 61).every(Boolean)).toBe(true);
    for (const x of [11, 23]) {
        for (let y = 32; y < 53; y++) {
            expect(centre[y * 64 + x]).toBeGreaterThan(0);
        }
    }
});

it('keeps thin strokes thin at maximum depth on plain and uniform layered drawings', () => {
    const grid = createSketch().grid.slice();
    for (let width = 1; width <= 5; width++) {
        for (let y = 0; y < width; y++) {
            grid.fill(4, y * 64 + width * 10, y * 64 + width * 10 + 7);
        }
    }
    const drawing = { ...createSketch(), grid };
    expect(computeRoundDepth(grid)).toBe(5);
    const choice = { ink: 4, open: [], depth: 16 };
    for (const profile of ['Solid', 'Blocky'] as const) {
        expect(previewSketch(drawing, [], { ...choice, profile }).depth).toBe(6);
    }
    const layered = composeDrawing([{ ...drawingLayer('edge', 1), depth: 3, grid }]);
    const soft = previewSketch(drawing, [], { ...choice, profile: 'Soft' });
    expect(previewSketch(layered, [], { ...choice, profile: 'Soft' })).toEqual(soft);
    const { cells } = computeVolume(soft);
    for (let width = 1; width <= 5; width++) {
        const middle = Math.floor(width / 2) * 64 + width * 10 + 3;
        expect(Math.abs(occupiedDepth(cells, middle) - width)).toBeLessThanOrEqual(1);
    }
});

it('rounds a layered body with an open handle and preserves both walls of a hollow seam', () => {
    const blank = createSketch().grid;
    const body = blank.map((_, i) => i % 64 < 12 && i < 18 * 64 ? 5 : 0);
    const wing = blank.map((_, i) => i % 64 >= 12 && i % 64 < 22 && i < 18 * 64 ? 9 : 0);
    const handle = computeStroke(wing, { tool: 'Rectangle', points: [4 * 64 + 21, 12 * 64 + 31], ink: 9 });
    const drawing = composeDrawing([
        { ...drawingLayer('body', 1), grid: body },
        { ...drawingLayer('wing', 2), grid: handle }
    ]);
    const before = structuredClone(drawing);
    const regions = computeOutlineRegions(drawing);
    const choice = { open: [regions[0].id], ink: 1, depth: computeRoundDepth(drawing.grid) };
    const soft = previewSketch(drawing, regions, { ...choice, profile: 'Soft' });
    expect(soft.depth).toBe(16);
    const { cells } = computeVolume(soft);
    expect(occupiedDepth(cells, 8 * 64 + 11)).toBe(16);
    expect(occupiedDepth(cells, 8 * 64 + 31)).toBe(2);
    expect(occupiedDepth(cells, 8 * 64 + 26)).toBe(0);
    const grip = 8 * 64 + 31;
    const thickness = computeThickness(soft.grid, undefined, { pixels: [grip], thickness: 'Sharp' });
    const sharp = previewSketch(drawing, regions, { ...choice, profile: 'Soft', thickness });
    const squared = computeVolume(sharp).cells;
    expect(occupiedDepth(squared, grip)).toBe(16);
    expect(squared.every((ink, index) => index % 4096 === grip ? ink === 9 : ink === cells[index])).toBe(true);
    const hollow = previewSketch(drawing, regions, { ...choice, profile: 'Hollow' });
    const seam = 12 * 4096 + 8 * 64 + 11;
    expect([...computeVolume(hollow).cells.slice(seam - 1, seam + 3)]).toEqual([0, 5, 9, 0]);
    expect(drawing).toEqual(before);
});

it('keeps a thin ear and a round belly when the feet are squared off', () => {
    const drawing = createSketch();
    const belly = 32 * 64 + 32;
    const ear = 17 * 64 + 28;
    const foot = 46 * 64 + 28;
    const oval = computeStroke(drawing.grid, { tool: 'Ellipse', ink: 4, points: [20 * 64 + 20, 44 * 64 + 44] });
    const body = computeStroke(oval, { tool: 'Fill', ink: 4, points: [belly] });
    const head = computeStroke(body, { tool: 'Brush', size: 5, ink: 5, points: [ear, ear + 5 * 64] });
    const grid = computeStroke(head, { tool: 'Brush', size: 5, ink: 9, points: [foot, foot - 4 * 64] });
    const ears = computeThicknessSelection(grid, [], { mode: 'Pick', start: ear, end: ear });
    const feet = computeThicknessSelection(grid, [], { mode: 'Pick', start: foot, end: foot });
    const thin = computeThickness(grid, undefined, { pixels: ears, thickness: 'Thin' });
    const thickness = computeThickness(grid, thin, { pixels: feet, thickness: 'Sharp' });
    const soft = previewSketch({ ...drawing, grid }, [], { profile: 'Soft', open: [], ink: 4, depth: 16, thickness });
    const { cells } = computeVolume(soft);
    expect(occupiedDepth(cells, ear)).toBe(2);
    expect(occupiedDepth(cells, belly)).toBe(16);
    expect(occupiedDepth(cells, belly + 10)).toBeLessThan(16);
    expect(occupiedDepth(cells, foot)).toBe(16);
});

it('refuses to stretch layers with authored depth, hidden or locked content, or overlapping paint', () => {
    const base = { ...drawingLayer('body', 1), grid: createSketch().grid.with(12, 4) };
    const detail = { ...drawingLayer('detail', 2), grid: createSketch().grid.with(13, 2) };
    for (const change of [{ depth: 3 }, { offset: 1 }, { visible: false }, { locked: true }, { grid: base.grid }]) {
        const drawing = composeDrawing([base, { ...detail, ...change }]);
        const soft = previewSketch(drawing, [], { profile: 'Soft', ink: 1, open: [], depth: 12 });
        expect(soft.depth).toBe(drawing.depth);
    }
});

it('picks a single ink island and lets a manual box cross colours without selecting openings', () => {
    const grid = createSketch().grid.slice();
    grid.fill(4, 62, 67);
    grid[126] = 3;
    grid[127] = 4;
    const island = computeThicknessSelection(grid, [], { mode: 'Pick', start: 62, end: 62 });
    expect([...island].sort((a, b) => a - b)).toEqual([62, 63, 127]);
    const expanded = computeThicknessSelection(grid, island, { mode: 'Add', start: 126, end: 61 });
    expect([...expanded].sort((a, b) => a - b)).toEqual([62, 63, 126, 127]);
    const removed = computeThicknessSelection(grid, expanded, { mode: 'Remove', start: 63, end: 127 });
    expect([...removed].sort((a, b) => a - b)).toEqual([62, 126]);
});

it('fits a tube to the selection and preserves neighbouring sections when a single cell is thinned', () => {
    const drawing = { ...createSketch(), grid: Array(4096).fill(4), depth: 16 };
    const choice = { profile: 'Soft' as const, open: [], ink: 4 };
    const baseline = computeVolume(previewSketch(drawing, [], choice));
    const middle = 32 * 64 + 32;
    const pixels = computeThicknessSelection(drawing.grid, [], {
        mode: 'Add',
        start: middle - 8 * 64 - 4,
        end: middle + 8 * 64 + 4
    });
    const tube = computeThickness(drawing.grid, undefined, { pixels, thickness: 'Tube' });
    const tubular = computeVolume(previewSketch(drawing, [], { ...choice, thickness: tube }));
    const centreDepth = occupiedDepth(tubular.cells, middle);
    expect(centreDepth).toBeGreaterThan(occupiedDepth(tubular.cells, middle + 4));
    expect(centreDepth).toBeLessThan(occupiedDepth(baseline.cells, middle));
    const neighbouring = middle + 64;
    const thin = computeThickness(drawing.grid, tube, { pixels: [neighbouring], thickness: 'Thin' });
    const thinned = computeVolume(previewSketch(drawing, [], { ...choice, thickness: thin }));
    expect(occupiedDepth(thinned.cells, neighbouring)).toBe(2);
    expect(occupiedDepth(thinned.cells, middle)).toBe(centreDepth);
    const puff = computeThickness(drawing.grid, thin, { pixels: [0], thickness: 'Puff' });
    const puffed = computeVolume(previewSketch(drawing, [], { ...choice, thickness: puff }));
    expect(occupiedDepth(puffed.cells, 0)).toBeGreaterThan(occupiedDepth(baseline.cells, 0));
    const restored = computeThickness(drawing.grid, puff, { pixels: [0, ...pixels], thickness: 'Reset' });
    const reset = computeVolume(previewSketch(drawing, [], { ...choice, thickness: restored }));
    expect(reset.cells).toEqual(baseline.cells);
});
