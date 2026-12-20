import { expect, it } from 'vitest';

import { computeStroke } from '../../../../apps/fjordfall/src/drawing/board/stroke.ts';
import {
    AREA,
    computeVolume,
    createSketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createClip } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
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

it('makes the body fuller than fine strokes on first turn without losing any coloured marks', async () => {
    for (const [x, y, ink] of [[20, 18, 3], [43, 45, 7]]) {
        const studio = await openStudio();
        const grid = drawing.grid.map((_, pixel) => {
            const dx = pixel % 64 - x;
            const dy = Math.floor(pixel / 64) - y;
            if ((dx / 14) ** 2 + (dy / 9) ** 2 <= 1) {
                return dx === -4 && dy === -3 ? 1 : ink;
            }
            return dx === 1 && dy < -8 && dy >= -15 || dx === -6 && dy === -16 ? 5 : 0;
        });
        const paper = { ...drawing, grid };
        studio.paint(paper);
        studio.create();
        const draft = studio.selection!;
        const { cells } = computeVolume(draft.sketch);
        const at = (pixel: number) => Array.from({ length: draft.sketch.depth }, (_, z) => cells[z * AREA + pixel]).filter(Boolean);
        const centre = y * 64 + x;
        expect(at(centre).length).toBeGreaterThan(at(centre + 13).length);
        expect(at(centre + 13).length).toBeGreaterThan(at(centre - 12 * 64 + 1).length);
        expect(grid.map((_, pixel) => at(pixel)[0] ?? 0)).toEqual(grid);
        expect(studio.snapshot().world.sketch).toEqual(paper);
        studio.outline('open');
        expect(studio.snapshot().outline?.blocked).toBe('');
        studio.outline('cancel');
        expect(studio.selection).toEqual(draft);
        await studio.dispose();
    }
});

it('leaves stepped corners and explicit paper depth intact on the first turn', async () => {
    const studio = await openStudio();
    const grid = drawing.grid.map((_, i) => {
        const x = i % 64, y = Math.floor(i / 64);
        return x >= 10 && x <= (y < 25 ? 28 : 37) && y >= 10 && y < 40 ? 2 : 0;
    });
    studio.paint({ ...drawing, grid });
    studio.create();
    expect(studio.selection!.sketch).toEqual({ ...drawing, grid });
    await studio.dispose();
    const custom = await openStudio();
    const oval = drawing.grid.map((_, i) => Math.hypot(i % 64 - 31, Math.floor(i / 64) - 31) < 10 ? 2 : 0);
    custom.paint({ ...drawing, grid: oval, depth: 4 });
    custom.create();
    expect(custom.selection!.sketch).toEqual({ ...drawing, grid: oval, depth: 4 });
    await custom.dispose();
});

it('keeps a mug handle clear through the body on first creation and when revisiting the shape', async () => {
    const studio = await openStudio();
    const mug = drawing.grid.map((_, pixel) => {
        const x = pixel % 64;
        const y = Math.floor(pixel / 64);
        if (x < 20 && y < 20) {
            return 3;
        }
        return x <= 32 && y >= 3 && y <= 16 && (x === 32 || y === 3 || y === 16) ? 6 : 0;
    });
    studio.paint({ ...drawing, grid: mug });
    studio.create();
    expect(studio.snapshot().outline).toBeUndefined();
    studio.outline('open');
    const preview = studio.snapshot().outline!;
    expect(preview.choice.open).toHaveLength(1);
    expect(preview.model.sketch.grid).toEqual(mug);
    const hole = 10 * 64 + 28;
    const volume = computeVolume(preview.model.sketch);
    for (let z = 0; z < preview.model.sketch.depth; z++) {
        expect(volume.cells[z * AREA + hole]).toBe(0);
    }
    studio.outline({ region: preview.choice.open[0], fill: true });
    expect(studio.snapshot().outline!.model.sketch.grid[hole]).toBeGreaterThan(0);
    studio.outline('undo');
    expect(studio.snapshot().outline!.model.sketch).toEqual(preview.model.sketch);
    studio.outline('cancel');
    expect(studio.snapshot().world.sketch.grid).toEqual(mug);
    await studio.dispose();

    const broken = await openStudio();
    const gap = 10 * 64 + 32;
    const paper = { ...drawing, grid: mug.with(gap, 0) };
    broken.paint(paper);
    broken.create();
    broken.outline('open');
    expect(broken.snapshot().outline!.repair?.gaps).toEqual([gap]);
    broken.outline('join');
    expect(broken.snapshot().outline!.model.sketch.grid).toEqual(mug);
    broken.outline('join');
    expect(broken.snapshot().outline!.model.sketch.grid).toEqual(paper.grid);
    await broken.dispose();
});

it('preserves both spaces in a key with joined loops, independently filling one around a painted centre', async () => {
    const studio = await openStudio();
    const key = drawing.grid.map((_, pixel) => {
        const x = pixel % 64;
        const y = Math.floor(pixel / 64);
        if (x >= 27 && x <= 56 && y >= 20 && y <= 24) {
            return 2;
        }
        if (x === 21 && y === 22) {
            return 8;
        }
        return x >= 3 && x <= 27 && y >= 16 && y <= 28 &&
                (x === 3 || x === 15 || x === 27 || y === 16 || y === 28)
            ? 4
            : 0;
    });
    studio.paint({ ...drawing, grid: key });
    studio.create();
    expect(studio.snapshot().outline).toBeUndefined();
    studio.outline('open');
    const preview = studio.snapshot().outline!;
    expect(preview.choice.open).toHaveLength(2);
    studio.outline({ region: preview.choice.open[1], fill: true });
    const filled = studio.snapshot().outline!.model.sketch;
    expect(filled.grid[22 * 64 + 21]).toBe(8);
    expect(filled.grid[22 * 64 + 20]).toBeGreaterThan(0);
    expect(filled.grid[22 * 64 + 10]).toBe(0);
    studio.outline('accept');
    expect(studio.snapshot().world.sketch.grid).toEqual(key);
    studio.beginPlacement('new');
    studio.place();
    expect(studio.snapshot().world.objects[0].sketch).toEqual(filled);
    await studio.dispose();
});

it('keeps a lone dot one block deep in Create, just like Wake up', async () => {
    const studio = await openStudio();
    const grid = drawing.grid.slice();
    grid[57] = 4;
    studio.paint({ ...drawing, grid });
    studio.create();
    expect(computeVolume(studio.selection!.sketch).count).toBe(1);
    expect(studio.snapshot().world.sketch.depth).toBe(6);
    await studio.dispose();
});

it('polishes a painted badge in relief while keeping the cutout, undo and original drawing', async () => {
    const studio = await openStudio();
    const pixels = drawing.grid.map((_, i) => {
        const x = i % 64;
        const y = Math.floor(i / 64);
        if (x >= 32 || y >= 32 || (x === 3 && y === 6)) {
            return 0;
        }
        return x === 16 && y === 16 ? 8 : 3;
    });
    studio.paint({ ...drawing, grid: pixels });
    studio.create();
    const original = studio.selection;
    studio.outline('polish');
    const model = studio.snapshot().outline!.model;
    expect(model.surface).toBe('Smooth');
    expect(model.sketch.depth).toBe(16);
    const { cells } = computeVolume(model.sketch);
    function column(x: number, y: number) {
        return Array.from({ length: 16 }, (_, z) => cells[z * AREA + y * 64 + x]).filter(Boolean);
    }
    expect(column(16, 16).length).toBeGreaterThan(column(15, 16).length);
    expect(column(16, 16).every((ink) => ink === 8)).toBe(true);
    expect(column(3, 6)).toEqual([]);
    expect(column(0, 0).length).toBeLessThan(column(15, 16).length);
    expect(studio.selection).toEqual(original);
    studio.outline('cancel');
    expect(studio.selection).toEqual(original);
    studio.outline('polish');
    studio.outline('accept');
    expect(studio.selection).toEqual(model);
    expect(studio.snapshot().world.sketch.grid).toEqual(pixels);
    studio.history(false);
    expect(studio.selection).toEqual(original);
    studio.history(true);
    expect(studio.selection).toEqual(model);
    await studio.dispose();
});

it('polishes the chosen fill and returns to its editable preview on cancel', async () => {
    const studio = await openStudio();
    studio.paint({ ...drawing, grid });
    studio.create();
    studio.outline('open');
    const preview = studio.snapshot().outline!;
    studio.outline('polish');
    const polished = studio.snapshot().outline!.model;
    expect(polished.surface).toBe('Smooth');
    expect(polished.sketch.grid).toEqual(preview.model.sketch.grid);
    studio.outline('cancel');
    expect(studio.snapshot().outline).toEqual(preview);
    await studio.dispose();
});

it('projects face markings on the painted front only and keeps a reversible two-sided choice', async () => {
    const studio = await openStudio();
    const eye = 64 * 20 + 20;
    const grid = drawing.grid.map((_, i) =>
        i === eye ? 16 : Math.abs(i % 64 - 20) <= 1 && Math.abs(Math.floor(i / 64) - 20) <= 1 ? 15 : i % 64 < 42 && i < 42 * 64 ? 3 : 0
    );
    studio.paint({ ...drawing, grid });
    studio.create();
    studio.outline('polish');
    const symmetric = studio.snapshot().outline!.model;
    studio.outline('front');
    const face = studio.snapshot().outline!.model;
    const { cells } = computeVolume(face.sketch);
    const column = cells.filter((ink, i) => i % AREA === eye && !!ink);
    expect(column[0]).toBe(3);
    expect(column.at(-1)).toBe(16);
    expect(face.sketch.grid).toEqual(grid);
    studio.outline('compare');
    studio.outline('compare');
    expect(studio.snapshot().outline!.model).toEqual(face);
    studio.outline('front');
    expect(studio.snapshot().outline!.model).toEqual(symmetric);
    await studio.dispose();
});

it('tries a tapered wing without treating a painted spot as a bump', async () => {
    const studio = await openStudio();
    const grid = drawing.grid.map((_, i) => {
        const x = i % 64, y = Math.floor(i / 64);
        if (x >= 10 && x < 30 && y >= 10 && y < 30) {
            return x === 18 && y === 20 ? 8 : 3;
        }
        return x >= 30 && x <= 52 && y >= 16 && y < 24 ? 5 : 0;
    });
    studio.paint({ ...drawing, grid });
    studio.create();
    const before = studio.selection;
    studio.outline('try shapes');
    const preview = studio.snapshot().outline!;
    expect(preview?.model.sketch.grid).toEqual(grid);
    function width(x: number) {
        return computeVolume(studio.snapshot().outline!.model.sketch).cells.filter((ink, i) => ink && i % AREA === 20 * 64 + x).length;
    }
    expect(width(18)).toBe(width(19));
    const wing = width(40);
    studio.outline('Plush');
    expect(width(40)).toBeGreaterThan(wing);
    studio.outline('cancel');
    expect(studio.selection).toEqual(before);
});
