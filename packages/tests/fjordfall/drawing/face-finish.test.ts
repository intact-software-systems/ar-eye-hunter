import { expect, it } from 'vitest';

import { shapePresets } from '../../../../apps/fjordfall/src/drawing/forms/shape-presets.ts';
import { reconcileCreation } from '../../../../apps/fjordfall/src/drawing/revision/reconcile-creation.ts';
import { protectedPartIssue } from '../../../../apps/fjordfall/src/drawing/revision/reconcile-parts.ts';
import { designSwimmer } from '../../../../apps/fjordfall/src/drawing/swimmer-design.ts';
import { editProjection, projectBlocks } from '../../../../apps/fjordfall/src/layers/projection/block-projections.ts';
import {
    isVersion,
    readVersionFile,
    type LibraryVersion
} from '../../../../apps/fjordfall/src/library/library-version.ts';
import { previewUpdates } from '../../../../apps/fjordfall/src/library/placement/preview-updates.ts';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
import { mergeWorld } from '../../../../apps/fjordfall/src/multiplayer/publication/merge-world.ts';
import { packWorld, unpackWorld } from '../../../../apps/fjordfall/src/multiplayer/publication/world-packet.ts';
import { computeSketchEdit } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { SurfaceAtlas } from '../../../../apps/fjordfall/src/scene/voxel-mesh.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validWorkspace, type WorkspaceSlot } from '../../../../apps/fjordfall/src/world/storage/workspace-slot.ts';
import { inspectWorld, readWorldFile } from '../../../../apps/fjordfall/src/world/world-file.ts';

const base = createWorld('bay');
const cube = {
    ...createObject(base, 'cube', { x: 0, z: 7 }),
    sketch: { ...base.sketch, depth: 1, grid: base.sketch.grid.map((_, i) => i < 2 ? 8 : 0) }
};
const lights = { effect: 'Lights', properties: { transparency: 25, gloss: 100, reflection: 50 } } as const;
const still = { effect: 'None', properties: { transparency: 0, gloss: 0, reflection: 0 } } as const;
const finished = { ...cube, sketch: { ...cube.sketch, faceFinishes: { 4: lights } } };

function scene(item: WorldObject) {
    return { ...base, objects: [item] };
}
const version: LibraryVersion = { format: 1, id: 'v1', parent: '', folder: 'Desk', kind: 'Draft', world: scene(finished) };
const slot: WorkspaceSlot = {
    version: 1,
    savedAt: 1,
    revision: 1,
    worldId: base.id,
    mode: 'Create',
    drawInk: 1,
    drawTool: 'Pencil',
    createInk: 1,
    createTool: 'Orbit',
    buildInk: 1,
    buildTool: 'Orbit',
    draft: finished,
    draftSource: base.sketch,
    pending: null,
    placement: 'new',
    selected: ''
};
it('round trips a finished draft across the workspace, library file, world and room boundaries', async () => {
    const world = scene(finished);
    expect(validWorkspace(slot, base)).toBe(true);
    expect((await readVersionFile(new File([JSON.stringify(version)], 'draft.json'))).right).toEqual(version);
    expect((await readWorldFile(new File([JSON.stringify(world)], 'world.json'))).right).toEqual(world);
    expect((await unpackWorld(await packWorld(world))).right).toEqual(world);
    expect(validWorkspace({ ...slot, draftSource: finished.sketch }, base)).toBe(false);
});
it('refuses noncanonical, empty and out-of-volume addresses or incomplete and invalid finishes', async () => {
    for (
        const faceFinishes of [
            {},
            { '04': lights },
            { '-1': lights },
            { '4.5': lights },
            { 12: lights },
            { 24576: lights },
            { 4: { ...lights, effect: 'Fire' } },
            { 4: { ...lights, ink: 5 } },
            { 4: { properties: lights.properties } },
            { 4: { ...lights, properties: { ...lights.properties, gloss: 101 } } },
            { 4: { ...lights, properties: { ...lights.properties, transparency: -1 } } },
            { 4: { ...lights, properties: { ...lights.properties, reflection: .5 } } }
        ]
    ) {
        const draft = JSON.parse(JSON.stringify({ ...cube, sketch: { ...cube.sketch, faceFinishes } }));
        const world = scene(draft);
        expect(inspectWorld(world).world).toBeUndefined();
        expect(isVersion({ ...version, world })).toBe(false);
        expect(validWorkspace({ ...slot, draft }, base)).toBe(false);
        expect((await unpackWorld(await packWorld(world))).left).toBeTruthy();
    }
});
it('rejects oversized finish payloads even on occupied blocks', async () => {
    const faceFinishes = Object.fromEntries(Array.from({ length: 50000 }, (_, address) => [address, lights]));
    const draft = { ...cube, sketch: { ...cube.sketch, depth: 3, grid: Array(4096).fill(8), faceFinishes } };
    const world = scene(draft);
    expect(inspectWorld(world).issues[0]).toContain('4 MiB');
    expect((await readWorldFile(new File([JSON.stringify(world)], 'world.json'))).left).toContain('4 MiB');
    expect(isVersion({ ...version, world })).toBe(false);
    expect(validWorkspace({ ...slot, draft }, base)).toBe(false);
});
it('uses face optics and animated tiles only on their own quads, including explicit None over ink effects', () => {
    const atlas = new SurfaceAtlas();
    const model = new CreationMesh({
        ...cube,
        surfaceEffects: { 8: 'Lava' },
        sketch: { ...cube.sketch, faceFinishes: { 4: lights, 5: still } }
    }, atlas.material);
    try {
        const { faces, mesh, animated, translucent } = model.pieces[0].surface;
        expect(animated).toBe(true);
        expect(translucent).toBe(true);
        const finish = mesh.geometry.getAttribute('paintFinish');
        const uv = mesh.geometry.getAttribute('uv');
        for (const [address, row, alpha, gloss, reflection] of [[4, 6, .75, 1, .5], [5, 0, 1, 0, 0], [10, 5, -1, 0, 0]]) {
            const start = faces.indexOf(address) * 4;
            expect(start).toBeGreaterThanOrEqual(0);
            for (let i = start; i < start + 4; i++) {
                expect(Math.floor(uv.getX(i) * 16)).toBe(7);
                expect(Math.floor(uv.getY(i) * 7)).toBe(row);
                expect([finish.getX(i), finish.getY(i), finish.getZ(i)]).toEqual([alpha, gloss, reflection]);
            }
        }
    }
    finally {
        model.dispose();
        atlas.material.dispose();
        atlas.map.dispose();
    }
});
it('follows both ends through depth changes, flips side addresses, and shifts blocks after a front pull', () => {
    const item = { ...cube, sketch: { ...cube.sketch, faceFinishes: { 0: still, 4: lights, 5: still } } };
    const deeper = reconcileCreation(item, 3).after;
    expect(deeper.sketch.faceFinishes).toEqual({ 49152: still, 4: lights, 49157: still });
    expect(reconcileCreation(deeper, 1).after.sketch).toEqual(item.sketch);
    const mirrored = designSwimmer(item, { flip: true, rounded: false, eye: false, tail: false, fin: false });
    expect(mirrored.sketch.faceFinishes).toEqual({ 379: still, 382: lights, 383: still });
    const raised = editProjection(item, projectBlocks(item).Front, { action: 'Raise', points: [1], ink: 4 });
    expect(raised).toMatchObject({ sketch: { faceFinishes: { 24576: still, 24580: lights, 24581: still } } });
});
it('warns before redraw, omits destructive rounding and clears the last finish on carve', () => {
    const thicker = { ...finished, sketch: { ...finished.sketch, depth: 6 } };
    expect(shapePresets(thicker.sketch).map((option) => option.name)).not.toContain('Round');
    const redraw = reconcileCreation(finished, { ...base.sketch, grid: cube.sketch.grid.map((ink, i) => i ? ink : 0) });
    expect(redraw.destructive).toBe(true);
    expect(redraw.details.join(' ')).toMatch(/finish/);
    expect(redraw.after.sketch.faceFinishes).toBeUndefined();
    const carved = editProjection(finished, projectBlocks(finished).Front, { action: 'Remove', points: [1], ink: 4 });
    expect(carved).not.toHaveProperty('sketch.faceFinishes');
    expect(carved).toMatchObject({ sketch: { overrides: { 0: 0 } } });
});
it('blocks direct and merged edits to locked or hidden parts, including resets', () => {
    for (const hidden of [true, false]) {
        const part = {
            id: 'tail',
            name: 'Tail',
            blocks: [0],
            pivot: 0,
            hidden,
            locked: !hidden,
            ability: 'Manual',
            axis: 'x',
            travel: 1,
            light: '#abcdef'
        } as const;
        const original = { ...finished, parts: [part] };
        const reset = { ...cube, parts: [part] };
        expect(computeSketchEdit(original, cube.sketch)).toBeUndefined();
        expect(protectedPartIssue(original, reset)).toContain('Tail');
        expect(mergeWorld(scene(original), scene(original), scene(reset)).left).toBeTruthy();
    }
});
it('combines different room faces, rejects conflicting changes, stale depth and object locks', () => {
    const other = { ...cube, sketch: { ...cube.sketch, faceFinishes: { 10: still } } };
    const conflict = { ...cube, sketch: { ...cube.sketch, faceFinishes: { 4: still } } };
    const merged = mergeWorld(scene(cube), scene(finished), scene(other));
    expect(merged.right?.objects[0].sketch.faceFinishes).toEqual({ 4: lights, 10: still });
    expect(mergeWorld(scene(cube), scene(finished), scene(conflict)).left).toBeTruthy();
    expect(mergeWorld(scene(finished), scene(cube), scene(conflict)).left).toBeTruthy();
    expect(mergeWorld(scene(finished), scene(finished), scene(cube)).right).toEqual(scene(cube));
    const deeper = scene(reconcileCreation(cube, 3).after);
    expect(mergeWorld(scene(cube), deeper, scene(finished)).left).toBeTruthy();
    expect(mergeWorld(scene(cube), scene(finished), deeper).left).toBeTruthy();
    const access = new HostPermissions('owner', 2, (id) => id);
    access.admit('guest', false);
    access.assign('guest', { role: 'Designer', team: '' });
    expect(access.allows('guest', scene(cube), scene(finished))).toBe(true);
    access.lock(cube.id, { owner: 'owner', team: '', drive: false, carry: false });
    expect(access.allows('guest', scene(cube), scene(finished))).toBe(false);
});
it('merges independent local and library finishes, including reset, without guessing across a reshape', () => {
    const local = { ...cube, libraryVersion: 'v1', sketch: { ...cube.sketch, faceFinishes: { 4: lights, 10: still } } };
    function preview(item: WorldObject) {
        const target = { ...version, parent: 'v1', id: 'v2', world: scene(item) };
        return previewUpdates({ world: scene(local), versions: [version, target], target, ids: [cube.id] });
    }
    expect(preview(cube).world?.objects[0].sketch.faceFinishes).toEqual({ 10: still });
    expect(preview({ ...cube, sketch: { ...cube.sketch, faceFinishes: { 10: lights } } }).issues[0]).toMatch(/finish/);
    expect(preview(reconcileCreation(finished, 2).after).world).toBeUndefined();
});
function row(start: number, colours: number[]) {
    return cube.sketch.grid.map((_, i) => colours[i - start] ?? 0);
}

const symmetric = row(29, [3, 3, 3, 3, 3, 3]);
it.each([
    {
        layer: 'two coloured blocks',
        original: { grid: row(31, [8, 2]) },
        redraw: { grid: row(31, [2, 7]) }
    },
    {
        layer: 'grid',
        original: { grid: row(29, [4, 1, 8, 8, 2, 5]) },
        redraw: { grid: row(29, [7, 2, 8, 8, 1, 4]) }
    },
    {
        layer: 'block overrides',
        original: { grid: symmetric, overrides: { 29: 4, 30: 1, 31: 8, 32: 8, 33: 2, 34: 5 } },
        redraw: { overrides: { 29: 7, 30: 2, 31: 8, 32: 8, 33: 1, 34: 4 } }
    },
    {
        layer: 'face paint',
        original: { grid: symmetric, faceInks: { 178: 4, 184: 1, 190: 8, 196: 8, 202: 2, 208: 5 } },
        redraw: { faceInks: { 178: 7, 184: 2, 190: 8, 196: 8, 202: 1, 208: 4 } }
    }
])('refuses flip and repaint under a new finish in rooms and placements for $layer', ({ original, redraw }) => {
    const item = { ...cube, sketch: { ...cube.sketch, ...original } };
    const local = { ...item, libraryVersion: 'v1', sketch: { ...item.sketch, faceFinishes: { 190: lights } } };
    const flip = { flip: true, rounded: false, eye: false, tail: false, fin: false };
    const flipped = designSwimmer(item, flip);
    expect(designSwimmer(local, flip).sketch.faceFinishes).toEqual({ 196: lights });
    const source = { ...version, world: scene(item) };
    function preview(changed: WorldObject) {
        const target = { ...source, id: 'v2', parent: 'v1', world: scene(changed) };
        return previewUpdates({ world: scene(local), versions: [source, target], target, ids: [cube.id] });
    }

    const retouched = { ...flipped, sketch: { ...flipped.sketch, overrides: { ...flipped.sketch.overrides, 31: 8 } } };
    const redrawn = { ...flipped, sketch: { ...flipped.sketch, ...redraw } };
    for (const changed of [flipped, retouched, redrawn]) {
        expect.soft(preview(changed).issues.join(' ')).toMatch(/finish/);
        expect.soft(mergeWorld(scene(item), scene(local), scene(changed)).left).toBeTruthy();
        expect.soft(mergeWorld(scene(item), scene(changed), scene(local)).left).toBeTruthy();
    }

    const repainted = { ...item, sketch: { ...item.sketch, overrides: { ...item.sketch.overrides, 32: 7 } } };
    const merged = mergeWorld(scene(item), scene(local), scene(repainted));
    const expected = { overrides: { 32: 7 }, faceFinishes: { 190: lights } };
    expect(merged.right?.objects[0].sketch).toMatchObject(expected);
    expect(preview(repainted).world?.objects[0].sketch).toMatchObject(expected);
});
