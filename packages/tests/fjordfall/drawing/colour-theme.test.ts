import { expect, it } from 'vitest';

import { previewTheme } from '../../../../apps/fjordfall/src/drawing/colour-theme.ts';
import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { composeDrawing, drawingLayer, validDrawing } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';

function marks(...inks: number[]) {
    const grid = createSketch().grid.slice();
    grid.splice(0, inks.length, ...inks);
    return grid;
}

const themes = ['Aurora', 'Sunset', 'Lagoon', 'Candy', 'Forest'] as const;

it.each([[15, 16], [14, 1], [14, 16], [15, 1]])(
    'keeps outline %i and gives light fill %i a different midtone for every theme',
    (outline, fill) => {
        const sketch = { ...createSketch(), grid: marks(fill, outline) };
        const fills = themes.map((name) => {
            const { drawing, error } = previewTheme(sketch, name, 'All');
            expect(error).toBe('');
            expect(drawing.grid[1]).toBe(outline);
            return drawing.grid[0];
        });
        expect(fills).toEqual([7, 3, 6, 5, 9]);
    }
);

it('gives one mark five different looks and keeps its material in all four finishes', () => {
    const sketch = { ...createSketch(), grid: marks(11, 27, 43, 59) };
    const colours = new Set<string>();
    for (const name of themes) {
        const { drawing, error } = previewTheme(sketch, name, 'All');
        expect(error).toBe('');
        const row = drawing.grid.slice(0, 4).map((ink) => drawing.palette[ink - 1]);
        expect(row.map((ink) => ink.material)).toEqual(['Paint', 'Timber', 'Steel', 'Glass']);
        expect(row.every((ink) => ink.colour === row[0].colour)).toBe(true);
        colours.add(row[0].colour);
        expect(drawing.grid[4]).toBe(0);
    }
    expect(colours.size).toBe(5);
    expect(sketch.grid.slice(0, 4)).toEqual([11, 27, 43, 59]);
});

it('uses a single ramp for the whole drawing, keeps contrast and rebuilds only derived depth cells', () => {
    const body = { ...drawingLayer('body', 1), grid: marks(15, 11, 11, 16) };
    const fin = { ...drawingLayer('fin', 2), grid: marks(0, 5, 0, 11), depth: 2 };
    const hidden = { ...drawingLayer('hidden', 3), grid: marks(11), visible: false };
    const locked = { ...drawingLayer('locked', 4), grid: marks(0, 0, 0, 0, 11), locked: true };
    const original = composeDrawing([body, fin, hidden, locked]);
    const { drawing, error } = previewTheme(original, 'Lagoon', 'All');
    expect(error).toBe('');
    const [base, wing, ...rest] = drawing.layers!;
    expect(base.grid[0]).toBe(15);
    expect(base.grid[3]).toBe(16);
    expect(base.grid[1]).toBe(wing.grid[3]);
    expect(base.grid[1]).not.toBe(wing.grid[1]);
    expect(rest).toEqual([hidden, locked]);
    expect(drawing.overrides[1]).toBe(base.grid[1]);
    expect(validDrawing(drawing)).toBe(true);
    expect(original.layers).toEqual([body, fin, hidden, locked]);
});

it('colours a connected part on one layer without crossing the body or recolouring the matching twin', () => {
    const body = { ...drawingLayer('body', 1), grid: marks(5, 5, 5, 5, 5) };
    const wing = { ...drawingLayer('wing', 2), grid: marks(6, 8, 0, 8, 6) };
    const drawing = composeDrawing([body, wing]);
    const one = previewTheme(drawing, 'Sunset', { layer: 'wing', point: 0 });
    expect(one.error).toBe('');
    expect(one.drawing.layers![1].grid.slice(0, 5)).toEqual([4, 2, 0, 8, 6]);
    expect(one.drawing.layers![0]).toEqual(body);
    const pair = previewTheme(drawing, 'Sunset', { layer: 'wing' });
    expect(pair.drawing.layers![1].grid.slice(0, 5)).toEqual([4, 2, 0, 2, 4]);
    const flat = previewTheme({ ...createSketch(), grid: wing.grid }, 'Sunset', { layer: '', point: 0 });
    expect(flat.drawing.grid).toEqual(one.drawing.layers![1].grid);
});

it('keeps all distinctions when more colours are present than theme swatches', () => {
    const drawing = { ...createSketch(), grid: marks(15, 14, 11, 9, 5, 12, 10, 7, 8, 16) };
    const next = previewTheme(drawing, 'Sunset', 'All');
    expect(next.error).toBe('');
    expect(new Set(next.drawing.grid.slice(0, 10)).size).toBe(10);
});

it('keeps the original when a theme already matches its highlight, shade and centre colour', () => {
    const sketch = { ...createSketch(), grid: marks(16, 3, 15) };
    const preview = previewTheme(sketch, 'Sunset', 'All');
    expect(preview.error).toContain('already match');
    expect(preview.drawing).toBe(sketch);
});

it('explains unavailable paint and edits that would be lost before changing anything', () => {
    const sketch = { ...createSketch(), grid: marks(5) };
    const locked = { ...drawingLayer('locked', 1), locked: true, grid: marks(5) };
    const drawing = composeDrawing([locked]);
    const protectedPaint = [
        createSketch(),
        drawing,
        { ...sketch, overrides: { 0: 1 } },
        { ...sketch, faceInks: { 5: 4 } },
        { ...drawing, overrides: { 0: 3 } }
    ];
    for (const original of protectedPaint) {
        const result = previewTheme(original, 'Sunset', 'All');
        expect(result.error).toBeTruthy();
        expect(result.drawing).toBe(original);
    }
    for (const scope of [{ layer: 'locked' }, { layer: 'missing' }, { layer: 'body', point: 2 }]) {
        const layered = composeDrawing([locked, { ...drawingLayer('body', 2), grid: marks(5) }]);
        expect(previewTheme(layered, 'Sunset', scope).error).toBeTruthy();
    }
});
