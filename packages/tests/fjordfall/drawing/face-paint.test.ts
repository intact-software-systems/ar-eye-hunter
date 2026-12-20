import { expect, it } from 'vitest';

import { AREA } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { shapePresets } from '../../../../apps/fjordfall/src/drawing/forms/shape-presets.ts';
import { reconcileCreation } from '../../../../apps/fjordfall/src/drawing/revision/reconcile-creation.ts';
import { protectedPartIssue } from '../../../../apps/fjordfall/src/drawing/revision/reconcile-parts.ts';
import { sculptStroke } from '../../../../apps/fjordfall/src/drawing/sculpt/block-stroke.ts';
import { designSwimmer } from '../../../../apps/fjordfall/src/drawing/swimmer-design.ts';
import { editProjection, projectBlocks } from '../../../../apps/fjordfall/src/layers/projection/block-projections.ts';
import { isVersion } from '../../../../apps/fjordfall/src/library/library-version.ts';
import { modelTarget } from '../../../../apps/fjordfall/src/materials/patterns/pattern-target.ts';
import { previewPattern } from '../../../../apps/fjordfall/src/materials/patterns/pixel-pattern.ts';
import { materialSample } from '../../../../apps/fjordfall/src/materials/picker/material-sample.ts';
import { effectTargets } from '../../../../apps/fjordfall/src/materials/surface-editor.tsx';
import { mergeWorld } from '../../../../apps/fjordfall/src/multiplayer/publication/merge-world.ts';
import { computeSketchEdit } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { SurfaceAtlas } from '../../../../apps/fjordfall/src/scene/voxel-mesh.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { inspectWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const base = createWorld('bay');
const model = {
    ...createObject(base, 'cube', { x: 0, z: 7 }),
    forward: 2,
    sketch: { ...base.sketch, depth: 2, grid: base.sketch.grid.map((_, i) => i === 0 ? 1 : 0) }
};
const front = AREA * 6 + 5;
function painted(faceInks: Record<number, number>) {
    return { ...model, sketch: { ...model.sketch, faceInks } };
}
const scene = (faceInks: Record<number, number>) => ({ ...base, objects: [painted(faceInks)] });
it('round trips sparse face colours and rejects malformed keys, unknown inks and empty cells in worlds and library copies', () => {
    const valid = scene({ [front]: 51 });
    function entry(world: typeof valid) {
        return { format: 1, id: 'v1', parent: '', folder: 'Desk', kind: 'Creation', world };
    }
    expect(inspectWorld(valid).issues).toEqual([]);
    expect(isVersion(entry(valid))).toBe(true);
    const invalid: Record<string, number>[] = [{}, { [front]: 65 }, { [front]: 0 }, { [front]: 1.2 }, { 6: 1 }, { [AREA * 12]: 1 }, { '-1': 3 }, { '01': 2 }];
    for (const inks of invalid) {
        const bad = scene(inks);
        expect(inspectWorld(bad).world).toBeUndefined();
        expect(isVersion(entry(bad))).toBe(false);
    }
});
it('uses the painted face for the eyedropper and texture coordinates of just that quad', () => {
    const item = painted({ [front]: 51 });
    expect(materialSample(item.sketch, item, 'Front').inks).toEqual([51]);
    const atlas = new SurfaceAtlas();
    const mesh = new CreationMesh(item, atlas.material);
    const { surface } = mesh.pieces[0];
    expect(surface.translucent).toBe(true);
    const uv = surface.mesh.geometry.getAttribute('uv');
    const coloured = surface.faces.filter((_, index) => uv.getY(index * 4) > .4);
    expect(coloured).toEqual([front]);
    mesh.dispose();
    atlas.material.dispose();
    atlas.map.dispose();
});
it('keeps face paint on its block through growth in front and behind, mirroring and destructive redraw preview', () => {
    const item = painted({ [front]: 4, 0: 5 });
    const next = reconcileCreation(item, 4);
    expect(next.after.sketch.faceInks).toEqual({ [3 * AREA * 6 + 5]: 4, 0: 5 });
    const removed = reconcileCreation(item, base.sketch);
    expect(removed.destructive).toBe(true);
    expect(removed.after.sketch.faceInks).toBeUndefined();
    const extended = editProjection(item, projectBlocks(item).Back, { action: 'Raise', points: [0], ink: 2 });
    if (typeof extended === 'string') {
        throw new Error(extended);
    }
    expect(extended.sketch.faceInks).toEqual({ [2 * AREA * 6 + 5]: 4, [AREA * 6]: 5 });
    const mirrored = designSwimmer(item, { flip: true, rounded: false, eye: false, tail: false, fin: false });
    expect(mirrored.sketch.faceInks).toEqual({ [(AREA + 63) * 6 + 5]: 4, [63 * 6 + 1]: 5 });
});
it('rejects painting locked or hidden faces and accepts another block', () => {
    for (const hidden of [true, false]) {
        const part = {
            id: 'part',
            name: 'Tail',
            blocks: [AREA],
            pivot: AREA,
            axis: 'x',
            travel: 1,
            light: '#abcdef',
            ability: 'Manual',
            hidden,
            locked: !hidden
        } as const;
        const item = { ...model, parts: [part] };
        expect(computeSketchEdit(item, painted({ [front]: 4 }).sketch)).toBeUndefined();
        expect(protectedPartIssue(item, { ...item, sketch: painted({ [front]: 4 }).sketch })).toContain('Tail');
        expect(computeSketchEdit(item, painted({ 0: 2 }).sketch)).toBeDefined();
    }
});
it('merges separate face strokes and refuses conflicting paint on the same face', () => {
    const original = { ...base, objects: [model] };
    const result = mergeWorld(original, scene({ 0: 2 }), scene({ [front]: 3 }));
    expect(result.right?.objects[0].sketch.faceInks).toEqual({ 0: 2, [front]: 3 });
    expect(mergeWorld(original, scene({ 0: 2 }), scene({ 0: 3 })).left).toBeTruthy();
});

it('applies a face-only finish to the sampled pigment, leaving the base ink and nearby sides alone', () => {
    const start = painted({ [front]: 4, 0: 5 });
    const target = modelTarget(start, 'Front', true);
    const next = previewPattern(target, { tile: Array(16).fill(51), turns: 0, scale: 1, channel: 'Surface' }, { scope: 'Region', point: 0 });
    expect(next.result.faceInks).toEqual({ [front]: 52, 0: 5 });
    expect(next.result.overrides).toEqual({});
    expect(effectTargets({ ...start, sketch: next.result }).map((t) => t.ink)).toContain(52);
});
it('removes face paint along with a block even with the single-block brush', () => {
    const start = painted({ [front]: 4, 0: 5 });
    const result = sculptStroke(start.sketch, {
        tool: 'Remove',
        strength: 1,
        shape: 'Brush',
        size: 1,
        mirror: 'Off',
        ink: 4,
        hits: [{ block: AREA, face: 5 }]
    });
    if (typeof result === 'string') {
        throw new Error(result);
    }
    expect(result.faceInks).toEqual({ 0: 5 });
});

it('protects manually painted edges from incompatible rounding and shape presets', () => {
    const item = { ...model, sketch: { ...model.sketch, depth: 6, faceInks: { 4: 5 } } };
    const result = designSwimmer(item, { flip: false, rounded: true, eye: false, tail: false, fin: false });
    expect(result.sketch.overrides).toEqual({});
    expect(shapePresets(item.sketch).map((option) => option.name)).not.toContain('Round');
});

it('keeps both painted ends exposed when thickening a one-block drawing', () => {
    const single = { ...model, sketch: { ...model.sketch, depth: 1, faceInks: { 4: 3, 5: 6 } } };
    const grown = reconcileCreation(single, 6);
    expect(grown.after.sketch.faceInks).toEqual({ 4: 3, [5 * AREA * 6 + 5]: 6 });
    expect(reconcileCreation(grown.after, 1).after.sketch.faceInks).toEqual(single.sketch.faceInks);
});
it('can clear a single painted side without knowing the underlying colour or disturbing other painted sides', () => {
    const original = painted({ [front]: 4, 0: 5 });
    const cleared = editProjection(original, projectBlocks(original).Front, { action: 'Clear face', points: [0], ink: 8 });
    expect(cleared).toEqual(painted({ 0: 5 }));
});

it('does not change the surface effect of a painted face on a locked part during a library update', () => {
    const part = {
        id: 'part',
        name: 'Tail',
        blocks: [AREA],
        pivot: AREA,
        axis: 'x',
        travel: 1,
        light: '#abcdef',
        ability: 'Manual',
        hidden: false,
        locked: true
    } as const;
    const item = { ...painted({ [front]: 4 }), parts: [part] };
    expect(protectedPartIssue(item, { ...item, surfaceEffects: { 4: 'Water' } })).toContain('Tail');
});
it('does not silently bury another player’s face paint when depth changes concurrently', () => {
    const original = { ...base, objects: [model] };
    const deeper = { ...base, objects: [reconcileCreation(model, 4).after] };
    expect(mergeWorld(original, deeper, scene({ [front]: 3 })).left).toBeTruthy();
    expect(mergeWorld(original, scene({ [front]: 3 }), deeper).left).toBeTruthy();
});
