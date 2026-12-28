import { expect, it } from 'vitest';

import { finishSculpting, startSculpting } from '../../../../apps/fjordfall/src/controls/sculpt-gesture.ts';
import {
    computeVolume,
    createSketch,
    type Sketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { sculptFootprint, type BlockStroke } from '../../../../apps/fjordfall/src/drawing/sculpt/block-stroke.ts';
import { computeSilhouette } from '../../../../apps/fjordfall/src/drawing/sculpt/silhouette/silhouette.ts';
import {
    bakedSketch,
    composeDrawing,
    drawingLayer
} from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { editProjection, projectBlocks } from '../../../../apps/fjordfall/src/layers/projection/block-projections.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { openStudioView, type StudioView } from '../../../../apps/fjordfall/src/world/studio-view.ts';

const world = createWorld('bay');
const source = composeDrawing([2080, 2081].map((pixel, index) => ({
    ...drawingLayer(String(index), index + 1),
    depth: index ? 1 : 2,
    direction: 'Back' as const,
    locked: !index,
    grid: createSketch().grid.map((_, i) => i === pixel ? 3 : 0)
})));
const item = { ...createObject(world, 'layers', { x: 0, z: 0 }), sketch: bakedSketch(source), forward: 2 };
const hit = { id: item.id, block: 6176, face: 5 };

function workshop(tool: BlockStroke['tool'], shape: BlockStroke['shape'], options: Partial<StudioView> = {}) {
    let view: StudioView = {
        ...openStudioView(world),
        draft: item,
        draftSource: source,
        mode: 'Create',
        ink: 8,
        tool,
        brush: { shape, size: 1, strength: 1, mirror: 'Off' },
        ...options
    };
    const history: WorldObject[] = [];
    function reshape(next: WorldObject) {
        history.push(view.draft!);
        view = { ...view, draft: next };
        return true;
    }
    return {
        room: undefined,
        history,
        get selection() {
            return view.draft!;
        },
        snapshot: () => view,
        message(notice: string) {
            view = { ...view, notice };
        },
        paint(sketch: Sketch) {
            return reshape({ ...view.draft!, sketch });
        },
        reshape
    };
}

it.each(
    [
        ['Remove', 'Lower'],
        ['Remove', 'Smooth'],
        ['Add', 'Raise'],
        ['Add', 'Puff'],
        ['Paint', 'Brush'],
        ['Paint', 'Wrap']
    ] as const
)('protects locked Create gestures for %s %s', (tool, shape) => {
    const studio = workshop(tool, shape);
    const edit = startSculpting(studio, hit)!;
    finishSculpting(studio, edit);
    expect(studio.selection).toBe(item);
    expect(studio.history).toEqual([]);
    expect(sculptFootprint(edit.stroke, computeVolume(item.sketch))).toEqual([]);
});
it('rejects a stale Create source but leaves Build brush edits independent of drawing layers', () => {
    const studio = workshop('Paint', 'Brush');
    const edit = startSculpting(studio, { ...hit, block: 2081 })!;
    finishSculpting({ ...studio, snapshot: () => ({ ...studio.snapshot(), draftSource: undefined }) }, edit);
    expect(studio.selection).toBe(item);
    expect(studio.history).toEqual([]);
    expect(studio.snapshot().notice).toMatch(/changed/i);
    const build = workshop('Paint', 'Brush', { mode: 'Build', dragBrush: studio.snapshot().brush });
    finishSculpting(build, startSculpting(build, hit)!);
    expect(build.history).toEqual([item]);
    expect(computeVolume(build.selection.sketch).cells[hit.block]).toBe(8);
});
it('clips mirrored lower and deep cuts at the first locked layer', () => {
    const cap = composeDrawing([
        { ...source.layers![1], depth: 2, grid: source.grid, direction: 'Front' },
        { ...source.layers![0], depth: 1 }
    ]);
    const draft = { ...item, sketch: bakedSketch(cap) };
    const brush = { shape: 'Lower', size: 1, strength: 2, mirror: 'Width' } as const;
    const studio = workshop('Remove', 'Lower', { draft, draftSource: cap, brush });
    const edit = startSculpting(studio, hit)!;
    finishSculpting(studio, edit);
    expect(studio.history).toEqual([draft]);
    const cells = computeVolume(studio.selection.sketch).cells;
    expect([cells[2080], cells[2081], cells[6176], cells[6177]]).toEqual([3, 0, 0, 0]);
});
it.each(['Brush', 'Lower'] as const)('skips a locked mirror in %s', (shape) => {
    const studio = workshop(shape === 'Brush' ? 'Paint' : 'Remove', shape, { brush: { shape, size: 1, strength: 1, mirror: 'Width' } });
    const edit = startSculpting(studio, { ...hit, block: 2081, face: 4 })!;
    finishSculpting(studio, edit);
    expect(studio.history).toEqual([item]);
    const cells = computeVolume(studio.selection.sketch).cells;
    expect([cells[2080], cells[2081]]).toEqual([3, shape === 'Brush' ? 8 : 0]);
    if (shape === 'Lower') {
        expect(sculptFootprint(edit.stroke, computeVolume(item.sketch))).toEqual([{ block: 2081, face: 4 }]);
    }
});
it('keeps the unlocked reflected target when the original brush hit is locked', () => {
    const brush = { shape: 'Brush', size: 1, strength: 1, mirror: 'Width' } as const;
    const studio = workshop('Paint', 'Brush', { brush });
    const edit = startSculpting(studio, { ...hit, block: 2080, face: 4 })!;
    finishSculpting(studio, edit);
    expect(studio.history).toEqual([item]);
    const cells = computeVolume(studio.selection.sketch).cells;
    expect([cells[2080], cells[2081]]).toEqual([3, 8]);
});
it.each(['Paint', 'Raise', 'Remove'] as const)('skips locked hits in six-view %s while retaining the free hit', (action) => {
    const view = projectBlocks(item).Front;
    const edit = { action, ink: 8, source };
    expect(editProjection(item, view, { ...edit, points: [0] })).toMatch(/lock/i);
    const mixed = editProjection(item, view, { ...edit, points: [0, 1] });
    const free = editProjection(item, view, { ...edit, points: [1] });
    expect(mixed).toEqual(free);
    expect(mixed).not.toBe(item);
    expect(typeof mixed).toBe('object');
});
it('rejects a Punch through a locked column but allows the neighbouring column', () => {
    const edit = { tool: 'Punch', size: 1, points: [2080] } as const;
    expect(computeSilhouette(item, edit, source)).toMatch(/lock/i);
    expect(computeSilhouette(item, { ...edit, points: [2081] }, source)).toMatchObject({ sketch: { overrides: { 2081: 0 } } });
});
