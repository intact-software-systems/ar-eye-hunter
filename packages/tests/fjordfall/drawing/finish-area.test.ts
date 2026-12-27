import {
    expect,
    it,
    vi
} from 'vitest';

import { exposedFaces } from '../../../../apps/fjordfall/src/drawing/exposed-faces.ts';
import { computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { projectBlocks } from '../../../../apps/fjordfall/src/layers/projection/block-projections.ts';
import { readVersionFile } from '../../../../apps/fjordfall/src/library/library-version.ts';
import { applyFinish } from '../../../../apps/fjordfall/src/materials/finishes/apply-finish.ts';
import { computeFinishArea, type FinishScope } from '../../../../apps/fjordfall/src/materials/finishes/finish-area.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { SurfaceAtlas } from '../../../../apps/fjordfall/src/scene/voxel-mesh.ts';
import {
    createObject,
    createWorld,
    type FjordWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import type { WorkspaceSlot } from '../../../../apps/fjordfall/src/world/storage/workspace-slot.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { inspectWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
import { WorldLibrary } from '../../../../apps/fjordfall/src/world/world-library.ts';

const lower = { ...drawingLayer('low', 1), depth: 2, grid: drawingLayer('low', 1).grid.map((_, i) => i < 2 ? 8 : 0) };
const upper = { ...drawingLayer('high', 2), depth: 1, grid: lower.grid.map((ink, i) => i === 1 ? ink : 0) };
const layers = [lower, upper, { ...lower, id: 'hidden', visible: false }];
it('keeps the lower layer behind identical ink and ignores concealed layers without adding saved fields', () => {
    const composition = composeDrawing(layers, 'owners');
    expect(composition.owners[1]).toBe(lower);
    expect(composition.owners[4096]).toBe(lower);
    expect(composition.owners[4097]).toBe(upper);
    expect(composition.owners[2]).toBeUndefined();
    expect(composition.drawing).toEqual(composeDrawing(layers));
    expect(composition.drawing).not.toHaveProperty('owners');
});

const source = composeDrawing(layers);
const world = { ...createWorld('test'), sketch: source };
const item = createObject(world, 'fish', { x: 0, z: 7 });
const lights = { effect: 'Lights', properties: { gloss: 50, transparency: 25, reflection: 10 } } as const;

function area(draft: WorldObject, scope: FinishScope, point = 0) {
    return computeFinishArea({ item: draft, source, view: projectBlocks(draft).Front, point, scope });
}
it('uses four neighbours and projected face ink without wrapping, crossing diagonals or finishing other sides', () => {
    const grid = source.grid.map((_, i) => i === 1 ? 3 : [0, 4, 66, 68].includes(i) ? 8 : 0);
    const painted = { ...item, sketch: { ...item.sketch, grid, depth: 1, faceInks: { 10: 8 } } };
    const region = area(painted, 'Connected colour', 4);
    expect(applyFinish(region, { preset: lights }).faceFinishes).toEqual({ 4: lights, 10: lights });
});
it('targets exposed faces of the winning layer through partial overlap, even with repainted faces', () => {
    const painted = { ...item, sketch: { ...item.sketch, faceInks: { 10: 2 } } };
    const target = area(painted, 'Drawing layer');
    expect(target.name).toBe('Layer 1');
    expect(applyFinish(target, { preset: lights }).faceFinishes).toEqual({
        0: lights,
        2: lights,
        3: lights,
        4: lights,
        7: lights,
        8: lights,
        9: lights,
        10: lights,
        24576: lights,
        24578: lights,
        24579: lights,
        24581: lights
    });
    const back = computeFinishArea({ item: painted, source, view: projectBlocks(painted).Back, point: 1, scope: 'Drawing layer' });
    expect(back.name).toBe('Layer 2');
    expect(applyFinish(back, { preset: lights }).faceFinishes).toEqual({ 24583: lights, 24584: lights, 24585: lights, 24587: lights });
});
it('rejects absent, ambiguous or locked layer ownership and never edits locked faces in other scopes', () => {
    const pick = { item, view: projectBlocks(item).Front, point: 0, scope: 'Drawing layer' } as const;
    expect(computeFinishArea({ ...pick, source: item.sketch }).issue).toMatch(/layer/i);
    const carved = { ...item, sketch: { ...item.sketch, overrides: { 0: 0 } } };
    expect(area(carved, 'Drawing layer').issue).toMatch(/shape/i);
    expect(area(carved, 'One face').issue).toBe('');
    const locked = composeDrawing([{ ...lower, locked: true }, upper]);
    for (const scope of ['One face', 'One block', 'Connected colour', 'Drawing layer'] as const) {
        const blocked = computeFinishArea({ ...pick, scope, source: locked });
        expect(blocked.issue).toContain('Layer 1');
        expect(applyFinish(blocked, { preset: lights })).toEqual(item.sketch);
    }
});
const part = {
    id: 'tail',
    name: 'Tail',
    blocks: [0],
    pivot: 0,
    hidden: false,
    locked: true,
    ability: 'Manual',
    axis: 'x',
    travel: 1,
    light: '#abcdef'
} as const;
it('refuses a region containing locked parts atomically and leaves hidden blocks untouched', () => {
    const locked = { ...item, parts: [part] };
    for (const scope of ['Connected colour', 'Drawing layer'] as const) {
        const target = area(locked, scope);
        expect(target.issue).toContain('Tail');
        expect(applyFinish(target, { preset: lights })).toEqual(locked.sketch);
    }
    const hidden = { ...item, parts: [{ ...part, hidden: true, locked: false }] };
    const next = applyFinish(area(hidden, 'Drawing layer'), { preset: lights });
    expect(next.faceFinishes?.[4]).toBeUndefined();
    expect(next.faceFinishes?.[10]).toEqual(lights);
});
it('preserves independent effects and properties on a block, applies a whole preset and restores each paint', async () => {
    const painted = {
        ...item,
        surfaceEffects: { 8: 'Water' as const },
        sketch: { ...item.sketch, faceInks: { 7: 2 }, faceFinishes: { 10: lights, 4: lights } }
    };
    const block = area(painted, 'One block');
    expect(block.sample).toEqual(lights);
    expect(block.mixed).toEqual({ effect: true, transparency: true, gloss: true, reflection: true });
    const next = applyFinish(block, { field: 'gloss', value: 50 });
    expect(next.faceFinishes).toEqual({
        4: lights,
        7: { effect: 'None', properties: { gloss: 50, reflection: 0, transparency: 0 } },
        8: { effect: 'Water', properties: { gloss: 50, reflection: 0, transparency: 16 } },
        9: { effect: 'Water', properties: { gloss: 50, reflection: 0, transparency: 16 } },
        10: lights
    });
    const polished = { ...painted, sketch: next };
    const effect = applyFinish(area(polished, 'One block'), { effect: 'Lava' });
    expect(effect.faceFinishes?.[10]).toEqual({ ...lights, effect: 'Lava' });
    const preset = applyFinish(area(polished, 'One block'), { preset: lights });
    expect(preset).toEqual({ ...painted.sketch, faceFinishes: { 4: lights, 7: lights, 8: lights, 9: lights, 10: lights } });
    const reset = applyFinish(area({ ...painted, sketch: preset }, 'One block'), 'reset');
    expect(reset).toEqual({ ...painted.sketch, faceFinishes: { 4: lights } });
    const version = { format: 1, id: 'v1', parent: '', folder: 'Fish', kind: 'Draft', world: { ...world, objects: [polished] } };
    expect((await readVersionFile(new File([JSON.stringify(version)], 'fish.json'))).right).toEqual(version);
    const atlas = new SurfaceAtlas();
    const model = new CreationMesh(polished, atlas.material);
    try {
        const { mesh, faces } = model.pieces[0].surface;
        const uv = mesh.geometry.getAttribute('uv');
        const optics = mesh.geometry.getAttribute('paintFinish');
        for (const [face, ink, row] of [[7, 1, 0], [8, 7, 4], [10, 7, 6]]) {
            const start = 4 * faces.indexOf(face);
            expect(Math.floor(uv.getX(start) * 16)).toBe(ink);
            expect(Math.floor(uv.getY(start) * 7)).toBe(row);
            expect(optics.getY(start)).toBe(.5);
        }
    }
    finally {
        model.dispose();
        atlas.material.dispose();
        atlas.map.dispose();
    }
});
it('identifies an oversized layer before accepting the edit and permits a smaller scope', () => {
    const layer = { ...lower, depth: 12, grid: lower.grid.map((_, i) => (i + Math.floor(i / 64)) % 2) };
    const drawing = composeDrawing([layer]);
    const large = createObject({ ...world, sketch: drawing }, 'reef', { x: 0, z: 7 });
    const pick = { item: large, source: drawing, view: projectBlocks(large).Front, point: 0 };
    const target = computeFinishArea({ ...pick, scope: 'Drawing layer' });
    expect(target.addresses.length).toBe(102400);
    const changed = applyFinish(target, { preset: lights });
    expect(inspectWorld({ ...world, objects: [{ ...large, sketch: changed }] }).issues[0]).toContain('4 MiB');
    const small = applyFinish(computeFinishArea({ ...pick, scope: 'One face' }), { preset: lights });
    expect(inspectWorld({ ...world, objects: [{ ...large, sketch: small }] }).world).toBeDefined();
});
it('refuses to infer ownership after a symmetric silhouette flips to the opposite grid', () => {
    const left = { ...lower, grid: lower.grid.map((_, i) => i === 31 ? 8 : 0) };
    const right = { ...upper, depth: 2, grid: lower.grid.map((_, i) => i === 32 ? 3 : 0) };
    const drawing = composeDrawing([left, right]);
    const flipped = { ...item, sketch: { ...item.sketch, grid: lower.grid.map((_, i) => i === 31 ? 3 : i === 32 ? 8 : 0) } };
    const target = computeFinishArea({ item: flipped, source: drawing, view: projectBlocks(flipped).Front, point: 0, scope: 'Drawing layer' });
    expect(target.issue).toMatch(/shape/i);
});

it.each([1400, 2230])('refuses a layer exceeding the workspace during creation or placement for %i pixels before recording history', async (length) => {
    const { studio, draft, pick, next } = await checkerboard(length);
    expect(studio.paint(next)).toBe(false);
    expect(studio.snapshot().notice).toContain('4 MiB');
    expect(studio.selection).toBe(draft);
    expect(studio.canUndo).toBe(false);
    const small = applyFinish(computeFinishArea({ ...pick, scope: 'One block' }), { preset: lights });
    expect(studio.paint(small)).toBe(true);
    studio.history(false);
    expect(studio.selection).toEqual(draft);
    expect(studio.canUndo).toBe(false);
    studio.history(true);
    expect(studio.sketch.faceFinishes).toEqual(small.faceFinishes);
    await studio.dispose();
});
it('keeps the same sketch when applying an already saved preset across the area', () => {
    const next = applyFinish(area(item, 'One block'), { preset: lights });
    expect(applyFinish(area({ ...item, sketch: next }, 'One block'), { preset: lights })).toBe(next);
});

async function openStudio(world: FjordWorld) {
    let slot = { world, savedAt: 1 };
    let saved: WorkspaceSlot | undefined;
    const nextId = () => 'reef';
    const library = new WorldLibrary({
        nextId,
        now: () => 1,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async () => slot,
            getAll: async () => [slot],
            set: async (_, value) => {
                slot = value;
            },
            close: async () => true
        }),
        openWorkspaces: async () => ({
            get: async () => saved,
            set: async (_, value) => {
                saved = value;
            },
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.files.start();
    return studio;
}

async function checkerboard(length: number) {
    const grid = lower.grid.map((_, i) => i < length ? (i + Math.floor(i / 64)) % 2 : 0);
    const drawing = composeDrawing(Array.from({ length: 8 }, (_, i) => ({ ...lower, id: 'layer' + i, grid, depth: 10 })));
    const studio = await openStudio({ ...world, sketch: drawing });
    studio.create();
    const draft = studio.selection!;
    const pick = { item: draft, source: drawing, view: projectBlocks(draft).Front, point: 0 };
    const next = applyFinish(computeFinishArea({ ...pick, scope: 'Drawing layer' }), { preset: lights });
    expect(inspectWorld({ ...world, objects: [{ ...draft, sketch: next }] }).world).toBeDefined();

    return { studio, draft, pick, next };
}
it('maintains a writable workspace through pending placement', async () => {
    const { studio, next } = await checkerboard(800);
    expect(studio.paint(next)).toBe(true);
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    expect(studio.snapshot().draftNotice).toBe('');
    studio.beginPlacement('new');
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    expect(studio.snapshot().draftNotice).toBe('');
    studio.place();
    expect(studio.snapshot().world.objects.length).toBe(1);
    await studio.dispose();
});

// Exercise the real 4 MiB limit through copy, undo and in-place save even on a shared runner.
it('keeps an oversized copy in Create with its undo history and allows applying in place', { timeout: 20_000 }, async () => {
    const overrides: Record<number, number> = {};
    for (let i = 4096; i < 4 * 4096; i++) {
        if ((i + Math.floor(i / 64)) % 2) {
            overrides[i] = 0;
        }
    }
    const sketch = { ...item.sketch, grid: Array<number>(4096).fill(8), depth: 4, overrides };
    const sides = Array.from(exposedFaces(computeVolume(sketch).cells)).filter(({ face }) => face !== 4);
    const faceFinishes = Object.fromEntries(sides.slice(0, 13000).map(({ i, face }) => [6 * i + face, lights]));
    const placed = { ...item, sketch: { ...sketch, faceFinishes } };
    const obstacle = { ...item, id: 'rock', z: 7.65 };
    const studio = await openStudio({ ...world, objects: [placed, obstacle] });
    studio.select(placed.id);
    await studio.editCreation();
    const draft = studio.selection!;
    const front = computeFinishArea({
        item: draft,
        source: studio.snapshot().draftSource,
        view: projectBlocks(draft).Front,
        point: 0,
        scope: 'Connected colour'
    });
    expect(front.addresses).toHaveLength(4096);
    const next = applyFinish(front, { preset: lights });
    expect(studio.paint(next)).toBe(true);
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    expect(studio.snapshot().draftNotice).toBe('');

    studio.saveAsNew();
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    expect(studio.snapshot().draftNotice).toBe('');
    expect(studio.snapshot().notice).toContain('4 MiB');
    expect(studio.snapshot().mode).toBe('Create');
    expect(studio.snapshot().pending).toBeUndefined();
    expect(studio.sketch).toBe(next);
    expect(studio.canUndo).toBe(true);
    expect(studio.paint({ ...next, depth: 16 })).toBe(true);
    studio.applyChanges();
    expect(studio.snapshot().mode).toBe('Create');
    expect(studio.snapshot().notice).toContain('4 MiB');
    expect(studio.snapshot().pending).toBeUndefined();
    studio.history(false);
    studio.history(false);
    studio.saveAsNew();
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    expect(studio.snapshot().draftNotice).toBe('');
    expect(studio.snapshot().pending).toBeDefined();
    studio.cancelPlacement();
    studio.history(true);
    const warnings = new Set<string>();
    const unsubscribe = studio.subscribe(() => {
        warnings.add(studio.snapshot().draftNotice);
    });
    studio.applyChanges();
    await vi.waitFor(() => expect(studio.snapshot().status).toBe('Saved'));
    await vi.waitFor(() => expect(studio.snapshot().draftSaving).toBe(false));
    unsubscribe();
    expect(warnings).toEqual(new Set(['']));
    expect(studio.snapshot().world.objects[0].sketch.faceFinishes?.[4]).toEqual(lights);
    await studio.dispose();
});
