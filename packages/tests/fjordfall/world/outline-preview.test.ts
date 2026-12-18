import { expect, it } from 'vitest';

import { computeStroke } from '../../../../apps/fjordfall/src/drawing/board/stroke.ts';
import { AREA, computeVolume, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { WorldLibrary } from '../../../../apps/fjordfall/src/world/world-library.ts';
import { butterfly } from '../drawing/butterfly.ts';

async function openStudio() {
    let id = 0;
    const nextId = () => String(++id);
    const library = new WorldLibrary({
        nextId,
        now: () => 1,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async () => undefined,
            set: async () => {},
            getAll: async () => [],
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.files.start();
    return studio;
}

const drawing = createSketch();
const grid = drawing.grid.map((_, i) => {
    const radius = Math.max(Math.abs(i % 64 - 10), Math.abs(Math.floor(i / 64) - 10));
    return radius === 6 || radius === 2 ? 3 : 0;
});

it('leaves checkerboard windows for manual preview instead of treating them as one body', async () => {
    const studio = await openStudio();
    const checkerboard = drawing.grid.map((_, i) => i < 1400 ? (i + Math.floor(i / 64)) % 2 : 0);
    studio.paint({ ...drawing, grid: checkerboard });
    studio.create();
    expect(studio.snapshot().outline).toBeUndefined();
    studio.outline('open');
    const regions = studio.snapshot().outline!.regions;
    expect(regions).toHaveLength(616);
    expect(regions.every((region) => region.pixels.length === 1)).toBe(true);
    expect(studio.sketch.grid).toEqual(checkerboard);
    await studio.dispose();
});

it('still suggests a body for the one empty pixel in a three by three outline', async () => {
    const studio = await openStudio();
    const rim = drawing.grid.map((_, i) => i < 3 * 64 && i % 64 < 3 && i !== 65 ? 4 : 0);
    studio.paint({ ...drawing, grid: rim });
    studio.create();
    expect(studio.snapshot().outline?.model.sketch.grid[65]).toBeGreaterThan(0);
    await studio.dispose();
});

it('previews a nested opening without changing either workspace and accepts a correction in one step', async () => {
    const studio = await openStudio();
    studio.paint({ ...drawing, grid });
    studio.create();
    const before = structuredClone(studio.selection);
    const preview = studio.snapshot().outline;
    expect(preview?.model.sketch.grid[650]).toBe(0);
    expect(preview?.model.sketch.grid[654]).toBeGreaterThan(0);
    studio.outline('cancel');
    expect(studio.selection).toEqual(before);
    expect(studio.canUndo).toBe(false);
    studio.outline('open');
    const opening = preview!.regions.find((region) => region.pixels.includes(650))!;
    studio.outline({ region: opening.id, fill: true });
    expect(studio.snapshot().outline?.model.sketch.grid[650]).toBeGreaterThan(0);
    studio.outline('undo');
    expect(studio.snapshot().outline?.model.sketch.grid[650]).toBe(0);
    studio.outline({ ink: 5 });
    studio.outline({ depth: 12 });
    expect(studio.snapshot().outline?.model.sketch.depth).toBe(12);
    studio.outline({ depth: 12 });
    studio.outline('undo');
    expect(studio.snapshot().outline?.model.sketch.depth).toBe(6);
    studio.outline({ depth: 12 });
    const corrected = structuredClone(studio.snapshot().outline!.model.sketch);
    studio.outline('accept');
    expect(studio.sketch).toEqual(corrected);
    expect(studio.sketch.grid[654]).toBe(5);
    expect(studio.snapshot().world.sketch).toEqual({ ...drawing, grid });
    expect(studio.snapshot().outline).toBeUndefined();
    studio.history(false);
    expect(studio.selection).toEqual(before);
    expect(studio.canUndo).toBe(false);
    studio.history(true);
    studio.beginPlacement('new');
    expect(studio.snapshot().pending?.sketch).toEqual(corrected);
    studio.place();
    expect(studio.snapshot().world.objects[0].sketch).toEqual(corrected);
    await studio.dispose();
});

it('keeps the preview through camera, name and heading changes and undoes only the shape', async () => {
    const studio = await openStudio();
    studio.paint({ ...drawing, grid });
    studio.create();
    studio.outline({ ink: 5 });
    studio.tool('Pan');
    studio.tool('Orbit');
    expect(studio.snapshot().outline?.model.sketch.grid[654]).toBe(5);
    expect(studio.update({ ...studio.selection!, name: 'Fin' })).toBe(true);
    expect(studio.update({ ...studio.selection!, forward: 1 })).toBe(true);
    const renamed = structuredClone(studio.selection);
    expect(studio.snapshot().outline?.model.sketch.grid[654]).toBe(5);
    studio.outline('accept');
    expect(studio.selection).toMatchObject({ name: 'Fin', forward: 1 });
    expect(studio.sketch.grid[654]).toBe(5);
    studio.history(false);
    expect(studio.selection).toEqual(renamed);
    await studio.dispose();
});

it('cannot apply a stale shape after another edit or switching to paint', async () => {
    const studio = await openStudio();
    studio.paint({ ...drawing, grid });
    studio.create();
    expect(studio.update({ ...studio.selection!, speed: 5 })).toBe(true);
    expect(studio.snapshot().outline).toBeUndefined();
    const edited = structuredClone(studio.selection);
    studio.outline('open');
    expect(studio.snapshot().outline).toBeDefined();
    studio.tool('Paint');
    studio.outline('accept');
    expect(studio.selection).toEqual(edited);
    await studio.dispose();
});

it('joins a one-pixel leak only on acceptance and leaves the original drawing open', async () => {
    const studio = await openStudio();
    const broken = grid.slice();
    broken[266] = 0;
    studio.paint({ ...drawing, grid: broken });
    studio.create();
    studio.outline('open');
    expect(studio.snapshot().outline?.model.sketch.grid[654]).toBe(0);
    studio.outline('join');
    const joined = studio.snapshot().outline!.model.sketch;
    expect(joined.grid[266]).toBe(3);
    expect(joined.grid[654]).toBeGreaterThan(0);
    expect(joined.grid[202]).toBe(0);
    expect(studio.sketch.grid).toEqual(broken);
    studio.outline('accept');
    expect(studio.sketch).toEqual(joined);
    expect(studio.snapshot().world.sketch.grid).toEqual(broken);
    studio.history(false);
    expect(studio.sketch.grid).toEqual(broken);
    await studio.dispose();
});

it('compares on a copy and preserves hidden carving, face paint and an animated part', async () => {
    const studio = await openStudio();
    studio.paint({ ...drawing, grid });
    studio.create();
    studio.outline('cancel');
    const animated = {
        id: 'frame',
        name: 'Frame',
        blocks: [266],
        locked: true,
        hidden: false,
        pivot: 266,
        axis: 'y',
        travel: 1,
        light: '#ffffff',
        ability: 'Automatic',
        clip: createClip('Swing', 'y', 1)
    } as const;
    const original = studio.selection!;
    const edits = [
        { sketch: { ...original.sketch, overrides: { [6 * 4096 + 266]: 0 } } },
        { sketch: { ...original.sketch, faceInks: { [266 * 6 + 4]: 9 } } },
        { parts: [animated] }
    ];
    for (const edit of edits) {
        const item = { ...original, ...edit };
        expect(studio.update(item)).toBe(true);
        const before = structuredClone(item);
        studio.outline('open');
        const preview = studio.snapshot().outline!;
        expect(preview.model.sketch.grid[654]).toBeGreaterThan(0);
        expect(preview.blocked).toMatch(/block|paint|part/i);
        studio.outline('accept');
        expect(studio.selection).toEqual(before);
        studio.outline('cancel');
        expect(studio.selection).toEqual(before);
        studio.history(false);
        expect(studio.selection).toEqual(original);
    }
    await studio.dispose();
});

it('keeps sharp machine corners through shape undo, reset and draft redo', async () => {
    const studio = await openStudio();
    const casing = drawing.grid.map((_, pixel) => pixel % 64 < 24 && pixel < 20 * 64 ? 4 : 0);
    studio.paint({ ...drawing, grid: casing });
    studio.create();
    const original = structuredClone(studio.selection);
    studio.outline('open');
    studio.outline('round');
    const rounded = studio.snapshot().outline!.model.sketch;
    const corners = [0, 23, 19 * 64, 19 * 64 + 23];
    studio.outline({ pixels: corners, thickness: 'Sharp' });
    const squared = studio.snapshot().outline!.model.sketch;
    const before = computeVolume(rounded).cells;
    const after = computeVolume(squared).cells;
    for (const corner of corners) {
        expect(before[corner]).toBe(0);
        expect(after[corner]).toBe(4);
    }
    studio.outline({ pixels: corners, thickness: 'Reset' });
    expect(studio.snapshot().outline!.model.sketch).toEqual(rounded);
    studio.outline('undo');
    expect(studio.snapshot().outline!.model.sketch).toEqual(squared);
    studio.outline('accept');
    studio.history(false);
    expect(studio.selection).toEqual(original);
    studio.history(true);
    expect(studio.sketch).toEqual(squared);
    await studio.dispose();
});

it('thins one wing without touching other columns and commits a combined shape as one draft edit', async () => {
    const studio = await openStudio();
    let painted = drawing.grid;
    for (const { ink, tool, points } of butterfly) {
        painted = computeStroke(painted, { ink, tool, points: points.map(([x, y]) => y * 64 + x) });
    }
    studio.paint({ ...drawing, grid: painted });
    studio.create();
    const original = structuredClone(studio.selection);
    studio.outline('open');
    studio.outline('round');
    const rounded = structuredClone(studio.snapshot().outline!.model.sketch);
    const left = painted.flatMap((ink, pixel) => ink === 5 && pixel % 64 < 32 ? [pixel] : []);
    studio.outline({ pixels: left, thickness: 'Thin' });
    const thinned = structuredClone(studio.snapshot().outline!.model.sketch);
    const before = computeVolume(rounded).cells;
    const after = computeVolume(thinned).cells;
    const selected = new Set(left);
    expect(after.every((ink, index) => selected.has(index % 4096) || ink === before[index])).toBe(true);
    expect(after.filter(Boolean).length).toBeLessThan(before.filter(Boolean).length);
    expect([...after.slice(8 * 4096, 9 * 4096)]).toEqual(painted);

    studio.outline({ pixels: left, thickness: 'Reset' });
    expect(studio.snapshot().outline!.model.sketch).toEqual(rounded);
    studio.outline('undo');
    expect(studio.snapshot().outline!.model.sketch).toEqual(thinned);
    const body = painted.flatMap((ink, pixel) => ink === 2 ? [pixel] : []);
    studio.outline({ pixels: body, thickness: 'Puff' });
    const puffed = structuredClone(studio.snapshot().outline!.model.sketch);
    expect(computeVolume(puffed).count).toBeGreaterThan(computeVolume(thinned).count);
    const antennae = painted.flatMap((ink, pixel) => ink === 14 ? [pixel] : []);
    studio.outline({ pixels: antennae, thickness: 'Tube' });
    const finished = structuredClone(studio.snapshot().outline!.model.sketch);
    expect(computeVolume(finished).count).toBeGreaterThan(computeVolume(puffed).count);
    expect(studio.selection).toEqual(original);
    studio.outline('accept');
    expect(studio.sketch).toEqual(finished);
    studio.history(false);
    expect(studio.selection).toEqual(original);
    expect(studio.canUndo).toBe(false);
    await studio.dispose();
});

it('restores the hollow model when undoing an opening that removed its last cavity', async () => {
    const studio = await openStudio();
    const rim = computeStroke(drawing.grid, { tool: 'Ellipse', ink: 4, points: [15 * 64 + 15, 49 * 64 + 49] });
    studio.paint({ ...drawing, grid: rim });
    studio.create();
    studio.outline({ ink: 2 });
    studio.outline({ depth: 12 });
    studio.outline({ pixels: [32 * 64 + 32], thickness: 'Thin' });
    const soft = structuredClone(studio.snapshot().outline!.model.sketch);
    const previews = studio.snapshot().outline!.options;
    for (const { profile, volume } of previews) {
        studio.outline({ profile });
        const current = studio.snapshot().outline!;
        expect(current.choice.profile).toBe(profile);
        expect(computeVolume(current.model.sketch).cells).toEqual(volume.cells);
    }
    studio.outline({ profile: 'Soft' });
    expect(studio.snapshot().outline!.model.sketch).toEqual(soft);
    studio.outline({ profile: 'Hollow' });
    const hollow = studio.snapshot().outline!;
    expect(hollow.choice.profile).toBe('Hollow');
    expect(hollow.model.sketch.depth).toBe(12);
    const shell = structuredClone(hollow.model.sketch);
    const centre = 32 * 64 + 32;
    const region = hollow.regions.find((region) => region.pixels.includes(centre))!;
    studio.outline({ region: region.id, fill: false });
    const open = studio.snapshot().outline!;
    expect(open.options.some((option) => option.profile === 'Hollow')).toBe(false);
    expect(open.choice.profile).not.toBe('Hollow');
    expect(open.model.sketch.grid[centre]).toBe(0);
    studio.outline('undo');
    expect(studio.snapshot().outline!.model.sketch).toEqual(shell);
    studio.outline('undo');
    expect(studio.snapshot().outline!.model.sketch).toEqual(soft);
    await studio.dispose();
});

it('tries a rounded body without filling a handle or changing the source, even after undo', async () => {
    const studio = await openStudio();
    const body = drawing.grid.map((_, index) => {
        const x = index % 64;
        const y = Math.floor(index / 64);
        return x < 20 && y < 20 || x >= 20 && x < 31 && (y === 6 || y === 12 || x === 30 && y > 6 && y < 12) ? 3 : 0;
    });
    studio.paint({ ...drawing, grid: body });
    studio.create();
    studio.outline('try-round');
    const preview = studio.snapshot().outline!;
    expect(preview.model.sketch.depth).toBe(16);
    expect(preview.model.sketch.grid).toEqual(body);
    studio.outline('undo');
    expect(studio.snapshot().outline!.model.sketch.depth).toBe(drawing.depth);
    expect(studio.snapshot().outline!.model.sketch.grid).toEqual(body);
    studio.outline('round');
    studio.outline('accept');
    expect(studio.selection!.sketch.depth).toBe(16);
    expect(studio.snapshot().world.sketch).toEqual({ ...drawing, grid: body });
    await studio.dispose();
});

it('keeps spray and light on selected strokes only and leaves scenery on the original paper', async () => {
    const studio = await openStudio();
    const source = drawing.grid.map((_, pixel) => [65, 67, 69, 71].includes(pixel) ? 7 : 0);
    studio.paint({ ...drawing, grid: source });
    studio.create();
    studio.outline('open');
    const original = studio.snapshot().outline!.model.sketch;
    studio.outline({ pixels: [65, 67, 69, 71], thickness: 'Paper only' });
    expect(studio.snapshot().outline!.model.sketch).toEqual(original);
    studio.outline({ pixels: [65], thickness: 'Spray' });
    studio.outline({ pixels: [67], thickness: 'Light rays' });
    studio.outline({ pixels: [71], thickness: 'Paper only' });
    studio.outline({ depth: 9 });
    const preview = studio.snapshot().outline!.model.sketch;
    const { cells } = computeVolume(preview);
    const column = (pixel: number) => Array.from(cells.keys()).filter((i) => i % AREA === pixel && cells[i]);
    for (const [pixel, effect] of [[65, 'Water'], [67, 'Lights']] as const) {
        const blocks = column(pixel);
        expect(blocks).toHaveLength(1);
        const finish = preview.faceFinishes?.[blocks[0] * 6];
        expect(finish?.effect).toBe(effect);
        expect(finish?.properties.transparency).toBeGreaterThan(0);
    }
    expect(preview.faceFinishes?.[column(69)[0] * 6]).toBeUndefined();
    expect(column(71)).toHaveLength(0);
    studio.outline({ pixels: [71], thickness: 'Reset' });
    expect(computeVolume(studio.snapshot().outline!.model.sketch).count).toBeGreaterThan(computeVolume(preview).count);
    studio.outline('undo');
    studio.outline('accept');
    expect(studio.snapshot().world.sketch.grid).toEqual(source);
    studio.beginPlacement('new');
    studio.place();
    expect(studio.snapshot().world.objects[0].sketch).toEqual(preview);
    await studio.dispose();
});
