import { expect, it } from 'vitest';

import { computeStroke } from '../../../../apps/fjordfall/src/drawing/board/stroke.ts';
import {
    AREA,
    computeVolume,
    createSketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { openStudio } from './open-studio.ts';

const drawing = createSketch();

it('fits a large square to a centred cube only on request and undoes in one step', async () => {
    const studio = await openStudio();
    const paper = { ...drawing, grid: drawing.grid.map((_, i) => i % 64 < 20 && i < 20 * 64 ? 4 : 0) };
    studio.paint(paper);
    studio.create();
    const original = studio.selection;
    studio.outline('try shapes');
    expect(studio.snapshot().outline!.model.sketch.grid).toEqual(paper.grid);
    studio.outline('Cube');
    const cube = studio.snapshot().outline!.model;
    expect(computeVolume(cube.sketch)).toMatchObject({
        minX: 2,
        maxX: 17,
        minRow: 2,
        maxRow: 17,
        minZ: 0,
        maxZ: 15,
        count: 4096
    });
    expect(cube.surface).toBeUndefined();
    expect(cube.sketch.palette).toEqual(paper.palette);
    expect(cube.sketch.grid.filter(Boolean)).toEqual(Array(256).fill(4));
    studio.outline('Blocky');
    expect(studio.snapshot().outline!.model).toEqual(original);
    studio.outline('Cube');
    studio.outline('accept');
    expect(studio.selection).toEqual(cube);
    expect(studio.snapshot().world.sketch).toEqual(paper);
    studio.history(false);
    expect(studio.selection).toEqual(original);
    await studio.dispose();
});

it('keeps every painted pixel in a smooth ball and a constant-section cylinder', async () => {
    const studio = await openStudio();
    const centre = 20 * 64 + 20;
    const grid = drawing.grid.map((_, i) => i === centre ? 8 : Math.hypot(i % 64 - 20, Math.floor(i / 64) - 20) <= 6 ? 2 : 0);
    studio.paint({ ...drawing, grid });
    studio.create();
    studio.outline('try shapes');
    studio.outline('Ball');
    const ball = studio.snapshot().outline!.model;
    expect(ball.surface).toBe('Smooth');
    expect(ball.sketch.depth).toBe(13);
    const { cells } = computeVolume(ball.sketch);
    expect(Array.from(cells.slice(6 * AREA, 7 * AREA))).toEqual(grid);
    expect(cells[centre]).toBe(8);
    expect(cells[centre + 4]).toBe(0);
    expect(cells[centre + 4 + 2 * AREA]).toBe(2);
    expect(cells[centre + 6 + 2 * AREA]).toBe(0);
    studio.outline('Cylinder');
    const cylinder = studio.snapshot().outline!.model;
    expect(cylinder.sketch.grid).toEqual(grid);
    expect(cylinder.sketch.depth).toBeGreaterThan(6);
    expect(computeVolume(cylinder.sketch).count).toBe(113 * cylinder.sketch.depth);
    await studio.dispose();
});

it.each(['Rectangle', 'Ellipse'] as const)('keeps a two-colour auto-filled %s editable after preview', async (tool) => {
    const studio = await openStudio();
    const rim = computeStroke(drawing.grid, { tool, points: [0, 19 * 65], ink: 3 });
    studio.paint({ ...drawing, grid: rim });
    studio.create();
    const fill = studio.snapshot().outline!;
    studio.outline('try shapes');
    studio.outline(tool === 'Rectangle' ? 'Cube' : 'Ball');
    const model = studio.snapshot().outline!.model;
    expect(computeVolume(model.sketch)).toMatchObject({ minX: 2, maxX: 17, minZ: 0, maxZ: 15 });
    expect(model.sketch.grid[2 * 64 + 9]).toBe(3);
    expect(model.sketch.grid[9 * 65]).toBe(fill.choice.ink);
    studio.outline('cancel');
    expect(studio.snapshot().outline).toEqual(fill);
    expect(studio.snapshot().world.sketch.grid).toEqual(rim);
    await studio.dispose();
});

it.each([
    [0, 23 * 65],
    [23 * 65, 0],
    [23, 23 * 64],
    [23 * 64, 23]
])('fits an auto-filled ellipse drawn from %i to %i without losing either colour', async (start, end) => {
    const studio = await openStudio();
    const rim = computeStroke(drawing.grid, { tool: 'Ellipse', points: [start, end], ink: 2 });
    studio.paint({ ...drawing, grid: rim });
    studio.create();
    const fill = studio.snapshot().outline!.choice.ink;
    studio.outline('try shapes');
    const preview = studio.snapshot().outline!.polish!;
    expect(preview.fitWarning).toBeUndefined();
    const ball = preview.choices.find(({ name }) => name === 'Ball');
    expect(ball?.fittedFrom).toBe(24);
    expect(ball?.model.sketch.grid[4 * 64 + 12]).toBe(2);
    expect(ball?.model.sketch.grid[12 * 65]).toBe(fill);
    await studio.dispose();
});

it('offers a smooth cylinder alongside a blocky disk with identical depth', async () => {
    const studio = await openStudio();
    const rim = computeStroke(drawing.grid, { tool: 'Ellipse', points: [0, 5 * 65], ink: 2 });
    const grid = computeStroke(rim, { tool: 'Fill', points: [3 * 65], ink: 2 });
    studio.paint({ ...drawing, grid });
    studio.create();
    const original = studio.selection!;
    expect(original.surface).toBeUndefined();
    studio.outline('try shapes');
    studio.outline('Cylinder');
    expect(studio.snapshot().outline!.model).toEqual({ ...original, surface: 'Smooth' });
    studio.outline('Blocky');
    expect(studio.snapshot().outline!.model).toEqual(original);
    await studio.dispose();
});

it('keeps only the original when the draft is already a crisp cube', async () => {
    const studio = await openStudio();
    const grid = drawing.grid.map((_, i) => i % 64 < 6 && i < 6 * 64 ? 2 : 0);
    studio.paint({ ...drawing, grid });
    studio.create();
    const original = studio.selection;
    studio.outline('try shapes');
    const choices = studio.snapshot().outline!.polish!.choices;
    expect(choices.map(({ name }) => name)).not.toContain('Cube');
    expect(choices.find(({ name }) => name === 'Blocky')?.model).toEqual(original);
    await studio.dispose();
});

it('withholds a fitted cube if it would lose a painted spot', async () => {
    const studio = await openStudio();
    const grid = drawing.grid.map((_, i) => i === 65 ? 9 : i % 64 < 20 && i < 20 * 64 ? 3 : 0);
    studio.paint({ ...drawing, grid });
    studio.create();
    studio.outline('try shapes');
    const preview = studio.snapshot().outline!;
    expect(preview.polish!.choices.map(({ name }) => name)).not.toContain('Cube');
    expect(preview.polish!.fitWarning).toMatch(/Cube.*paint/);
    studio.outline('Cube');
    expect(studio.snapshot().outline!.model.sketch.grid).toEqual(grid);
    await studio.dispose();
});

it('recognises a filled disk with a rounded rim but leaves an opening clear', async () => {
    const studio = await openStudio();
    const grid = drawing.grid.map((_, i) => Math.hypot(i % 64 - 30, Math.floor(i / 64) - 30) < 10 ? 4 : 0);
    studio.paint({ ...drawing, grid });
    studio.create();
    studio.outline('try shapes');
    const options = studio.snapshot().outline!.polish!.choices;
    expect(options.map(({ name }) => name)).toEqual(expect.arrayContaining(['Ball', 'Cylinder']));
    await studio.dispose();

    const ring = await openStudio();
    ring.paint({ ...drawing, grid: grid.with(30 * 65, 0) });
    ring.create();
    ring.outline('try shapes');
    const choices = ring.snapshot().outline!.polish!.choices;
    expect(choices.map(({ name }) => name)).not.toContain('Ball');
    expect(choices.map(({ name }) => name)).not.toContain('Cylinder');
    await ring.dispose();
});
