import { expect, it } from 'vitest';

import { computeDrawingIdeas } from '../../../../apps/fjordfall/src/drawing/compute-drawing-ideas.ts';
import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { floodPixels } from '../../../../apps/fjordfall/src/drawing/outline-regions.ts';
import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import {
    selectArea,
    selectLasso,
    selectPart,
    transformSelection
} from '../../../../apps/fjordfall/src/layers/selection/drawing-selection.ts';

const grid = createSketch().grid.slice();
grid[0] = 1;
grid[1] = 2;
grid[66] = 3;
grid[4] = 4;
grid[68] = 5;
const source = { ...createSketch(), grid };
const area = selectArea(66, 0);

it('bows a single horizontal stroke between its two fixed tips', () => {
    const line = createSketch().grid.slice().fill(5, 32 * 64 + 16, 32 * 64 + 49);
    const part = selectPart(line, 32 * 64 + 32)!;
    const bent = transformSelection({ ...createSketch(), grid: line }, '', { ...part, bend: 3 });
    expect(bent.error).toBe('');
    expect(bent.drawing.grid[35 * 64 + 32]).toBe(5);
    expect(bent.drawing.grid[32 * 64 + 16]).toBe(5);
    expect(bent.drawing.grid[32 * 64 + 48]).toBe(5);
});

it('bows a narrow upright part along its height even when attached from the side', () => {
    const mast = grid.map((_, i) => i % 64 === 32 && i >= 16 * 64 && i < 49 * 64 ? 5 : 0);
    const drawing = composeDrawing([
        { ...drawingLayer('hull', 1), grid: createSketch().grid.with(48 * 64 + 31, 2) },
        { ...drawingLayer('mast', 2), grid: mast }
    ]);
    const part = selectPart(mast, 32 * 64 + 32)!;
    const bent = transformSelection(drawing, 'mast', { ...part, scaledWidth: 2, bend: 3 });
    expect(bent.error).toBe('');
    expect(bent.drawing.grid.slice(32 * 64 + 35, 32 * 64 + 37)).toEqual([5, 5]);
    expect(bent.drawing.grid.slice(48 * 64 + 31, 48 * 64 + 34)).toEqual([2, 5, 5]);
});

it('bends either dragon wing along its span without pulling the root away from the body', () => {
    const body = grid.map((_, i) => i % 64 >= 22 && i % 64 < 42 && i >= 22 * 64 && i < 42 * 64 ? 5 : 0);
    const dragon = computeDrawingIdeas(body).find((idea) => idea.name === 'Dragon')!;
    const parts = dragon.grid.map((ink, i) => body[i] ? 0 : ink);
    const drawing = composeDrawing([
        { ...drawingLayer('body', 1), grid: body },
        { ...drawingLayer('parts', 2), grid: parts }
    ]);
    for (const point of [32 * 64 + 15, 32 * 64 + 48]) {
        const wing = selectPart(parts, point)!;
        for (const bend of [-1, -2, -3, 1, 2, 3]) {
            const result = transformSelection(drawing, 'parts', { ...wing, bend });
            const bent = result.drawing.grid;
            expect(result.error).toBe('');
            expect(floodPixels([32 * 64 + 32], (i) => !!bent[i]).size).toEqual(dragon.grid.filter(Boolean).length);
            expect(bent).not.toEqual(dragon.grid);
        }
    }
});

it('takes one connected multicolour part and leaves diagonals and the layer underneath alone', () => {
    const wing = Object.freeze(grid.with(65, 9).with(131, 10).with(63, 7));
    const part = selectPart(wing, 66)!;
    expect(part).toMatchObject({ left: 0, top: 0, width: 3, height: 2, bend: 0 });
    expect(selectPart(wing, 64)).toBeUndefined();
    const drawing = composeDrawing([
        { ...drawingLayer('body', 1), grid: grid.map(() => 8) },
        { ...drawingLayer('wing', 2), grid: wing }
    ]);
    const moved = transformSelection(drawing, 'wing', { ...part, x: 8 });
    expect([...moved.source]).toEqual([0, 1, 65, 66]);
    expect(moved.drawing.grid[65]).toBe(8);
    expect(moved.drawing.grid.slice(73, 75)).toEqual([9, 3]);
    expect(moved.drawing.grid[131]).toBe(10);
});

it('bends scaled rows around a fixed top and bottom before turning the part', () => {
    const mark = selectArea(0, 0);
    const bow = { ...mark, scaledHeight: 5, bend: 4, x: 9, y: 8 };
    const bent = transformSelection(source, '', bow);
    expect([...bent.destination]).toEqual([521, 588, 653, 716, 777]);
    const turned = transformSelection(source, '', { ...bow, bend: -4, turns: 1 });
    expect([...turned.destination]).toEqual([525, 332, 267, 330, 521]);
    const short = transformSelection(source, '', { ...bow, scaledHeight: 2 });
    expect([...short.destination]).toEqual([521, 585]);
});

it('rejects a bend beyond any canvas edge before erasing or wrapping a painted row', () => {
    const bow = { ...selectArea(0, 0), scaledHeight: 4, bend: 2 };
    for (const placement of [{ x: 62 }, { x: 1, bend: -2 }, { y: 62, turns: 1 }, { y: 1, turns: 3 }, { bend: NaN }]) {
        const rejected = transformSelection(source, '', { ...bow, ...placement });
        expect(rejected.error).toBeTruthy();
        expect(rejected.destination.size).toBe(0);
        expect(rejected.drawing).toBe(source);
    }
    const hollow = { ...selectArea(0, 128), x: 63, bend: 2 };
    expect(transformSelection(source, '', hollow).error).toBe('');
});

it('keeps the notch of a concave lasso intact when moving and erasing', () => {
    const selection = selectLasso([0, 4, 68, 65, 257, 256]);
    const marks = grid.slice();
    marks[256] = 6;
    marks[260] = 7;
    const drawing = { ...source, grid: marks };
    const moved = transformSelection(drawing, '', { ...selection, x: 8 });
    expect(moved.drawing.grid[260]).toBe(7);
    expect(moved.drawing.grid[268]).toBe(0);
    expect(moved.drawing.grid[264]).toBe(6);
    expect(moved.drawing.grid[256]).toBe(0);
    const erased = transformSelection(drawing, '', { ...selection, mode: 'Erase' });
    expect(erased.drawing.grid.filter(Boolean)).toEqual([7]);
    expect(marks[256]).toBe(6);
});

it('resizes opaque pixels before rotate and flip, reports overwritten paint and protects blank cells', () => {
    const enlarged = { ...area, scaledWidth: 6, scaledHeight: 4, mode: 'Copy' as const, x: 4 };
    const preview = transformSelection(source, '', enlarged);
    expect(preview.drawing.grid.slice(4, 10)).toEqual([1, 1, 2, 2, 0, 0]);
    expect(preview.drawing.grid[3 * 64 + 9]).toBe(3);
    expect(preview.overwrites).toBe(2);
    const rotated = transformSelection(source, '', { ...enlarged, turns: 1, flip: true });
    expect(rotated.drawing.grid[4]).toBe(3);
    expect(rotated.drawing.grid[5 * 64 + 7]).toBe(1);
    expect(rotated.drawing.grid[0]).toBe(1);
    for (const scaledWidth of [0, 1.5, 61, NaN]) {
        expect(transformSelection(source, '', { ...enlarged, scaledWidth }).drawing).toBe(source);
    }
});

it('never clears a sparse selection when shrinking would discard every painted pixel', () => {
    const sparse = selectArea(0, 130);
    const result = transformSelection(source, '', { ...sparse, scaledWidth: 1, scaledHeight: 1 });
    expect(result.error).toBeTruthy();
    expect(result.drawing).toBe(source);
});
it('rotates a reverse selection clockwise and moves it from its top left corner without mutating the source', () => {
    const preview = transformSelection(source, '', { ...area, x: 7, y: 2, turns: 1 });
    expect(preview.drawing.grid[136]).toBe(1);
    expect(preview.drawing.grid[200]).toBe(2);
    expect(preview.drawing.grid[263]).toBe(3);
    expect(preview.drawing.grid[0]).toBe(0);
    expect(grid[0]).toBe(1);
    expect(preview.overwrites).toBe(0);
});
it('copies only opaque ink, reports real conflicts and never clips a selection at the edge', () => {
    const change = { ...area, x: 4, mode: 'Copy' as const };
    const preview = transformSelection(source, '', change);
    expect(preview.drawing.grid.slice(0, 6)).toEqual([1, 2, 0, 0, 1, 2]);
    expect(preview.drawing.grid[68]).toBe(5);
    expect(preview.overwrites).toBe(1);
    expect(transformSelection(source, '', { ...change, x: 62 }).error).toBeTruthy();
    expect(transformSelection(source, '', { ...change, y: -1 }).error).toBeTruthy();
});
it('flips in place without treating the old pixels as conflicts', () => {
    const preview = transformSelection(source, '', { ...area, flip: true });
    expect(preview.drawing.grid.slice(0, 3)).toEqual([0, 2, 1]);
    expect(preview.drawing.grid[64]).toBe(3);
    expect(preview.overwrites).toBe(0);
});
it('erases on the selected layer only, revealing paint underneath', () => {
    const bottom = { ...drawingLayer('base', 1), grid };
    const top = { ...drawingLayer('eye', 2), grid: grid.map((n) => n ? 6 : 0) };
    const drawing = composeDrawing([bottom, top]);
    const result = transformSelection(drawing, 'eye', { ...area, mode: 'Erase' });
    expect(result.drawing.grid[0]).toBe(1);
    expect(result.drawing.grid[4]).toBe(6);
    expect(result.drawing.layers?.[1].grid[0]).toBe(0);
    for (const layer of [{ ...top, visible: false }, { ...top, locked: true }, bottom]) {
        expect(transformSelection(composeDrawing([layer]), 'eye', area).error).toBeTruthy();
    }
});
