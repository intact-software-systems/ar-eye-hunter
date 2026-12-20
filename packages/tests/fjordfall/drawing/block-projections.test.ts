import { expect, it } from 'vitest';

import {
    AREA,
    computeVolume,
    createSketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    bakedSketch,
    composeDrawing,
    drawingLayer
} from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import {
    editProjection,
    projectBlocks,
    sides
} from '../../../../apps/fjordfall/src/layers/projection/block-projections.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const grid = createSketch().grid.slice();
for (const i of [66, 67, 130, 131]) {
    grid[i] = 1;
}
const world = createWorld('project');
const item = { ...createObject({ ...world, sketch: { ...createSketch(), grid, depth: 2 } }, 'box', { x: 0, z: 0 }), forward: 2 };
const a = 66, b = 67, c = 130, d = 131;
const e = a + AREA, f = b + AREA, g = c + AREA, h = d + AREA;

it.each(['Face', 'Clear face'] as const)('respects locked drawing layers and uncertain ownership for %s', (action) => {
    const source = composeDrawing([2080, 2081].map((pixel, index) => ({
        ...drawingLayer(String(index), index + 1),
        depth: 1,
        locked: !index,
        grid: grid.map((_, i) => i === pixel ? 3 : 0)
    })));
    const sketch = { ...bakedSketch(source), faceInks: { 12484: 7, 12490: 7 } };
    const model = { ...item, sketch };
    const view = projectBlocks(model).Back;
    const edit = { action, ink: 8, source };
    expect(view.blocks).toEqual([2081, 2080]);
    expect(editProjection(model, view, { ...edit, points: [1] })).toMatch(/lock/i);
    const allowed = editProjection(model, view, { ...edit, points: [0] });
    if (typeof allowed === 'string') {
        throw Error(allowed);
    }
    expect(allowed.sketch.faceInks).toEqual(action === 'Face' ? { 12484: 7, 12490: 8 } : { 12484: 7 });
    const shifted = { ...model, sketch: { ...sketch, overrides: { 2080: 0 } } };
    expect(editProjection(shifted, projectBlocks(shifted).Back, { ...edit, points: [0] })).toMatch(/lock/i);
});
it('shows the closest block in each ray with the same orientation as the six workshop cameras', () => {
    const views = projectBlocks(item);
    expect(views.Front.blocks).toEqual([e, f, g, h]);
    expect(views.Back.blocks).toEqual([b, a, d, c]);
    expect(views.Left.blocks).toEqual([a, e, c, g]);
    expect(views.Right.blocks).toEqual([f, b, h, d]);
    expect(views.Top.blocks).toEqual([a, b, e, f]);
    expect(views.Bottom.blocks).toEqual([g, h, c, d]);
});
it('edits the very same corner from the front, right and top and exposes the next block in all three views', () => {
    const views = projectBlocks(item);
    const result = editProjection(item, views.Front, { action: 'Remove', points: [1], ink: 2 });
    if (typeof result === 'string') {
        throw new Error(result);
    }
    const next = projectBlocks(result);
    expect(next.Front.blocks[1]).toBe(b);
    expect(next.Right.blocks[0]).toBe(e);
    expect(next.Top.blocks[3]).toBe(d + AREA);
    expect(computeVolume(result.sketch).count).toBe(7);
    expect(computeVolume(item.sketch).count).toBe(8);
});
it('paints across stepped faces and interpolates fast drags without painting through the front', () => {
    const grid = item.sketch.grid.slice();
    grid[68] = 1;
    const wide = { ...item, sketch: { ...item.sketch, grid, overrides: { [f]: 0 } } };
    const result = editProjection(wide, projectBlocks(wide).Front, { action: 'Paint', ink: 5, points: [0, 2] });
    if (typeof result === 'string') {
        throw new Error(result);
    }
    expect(result.sketch.overrides).toEqual({ [e]: 5, [b]: 5, [f]: 0, [68 + AREA]: 5 });
});
it('grows from the back and shifts the attached camera with the original blocks', () => {
    const anchored = { ...item, camera: { block: e, yaw: 0, pitch: 0 } };
    const result = editProjection(anchored, projectBlocks(anchored).Back, { action: 'Raise', points: [0], ink: 4 });
    if (typeof result === 'string') {
        throw new Error(result);
    }
    expect(result.sketch.depth).toBe(3);
    expect(result.camera?.block).toBe(e + AREA);
    expect(computeVolume(result.sketch).count).toBe(9);
});

it('turns the projections with Set as front', () => {
    const views = projectBlocks({ ...item, forward: 3 });
    expect(views.Front.blocks).toEqual([f, b, h, d]);
    expect(views.Top.blocks).toEqual([e, a, f, b]);
    expect(views.Bottom.blocks).toEqual([g + 1, c + 1, g, c]);
});

it('selects through a hidden part without ever painting that part', () => {
    const hidden = {
        id: 'eye',
        name: 'Eye',
        blocks: [e],
        pivot: e,
        axis: 'x',
        ability: 'Manual',
        travel: 1,
        light: '#ffffff',
        hidden: true,
        locked: false
    } as const;
    const model = { ...item, parts: [hidden] };
    const view = projectBlocks(model).Front;
    expect(view.blocks[0]).toBe(a);
    const painted = editProjection(model, view, { points: [0], action: 'Paint', ink: 6 });
    if (typeof painted === 'string') {
        throw new Error(painted);
    }
    expect(painted.sketch.overrides).toEqual({ [a]: 6 });
});

it('paints one face without colouring the other five and clears it by restoring the block ink', () => {
    const single = { ...item, sketch: { ...item.sketch, grid: grid.map((ink, i) => i === a ? ink : 0), depth: 1 } };
    for (const side of sides) {
        const view = projectBlocks(single)[side];
        const next = editProjection(single, view, { action: 'Face', points: [0], ink: 51 });
        if (typeof next === 'string') {
            throw new Error(next);
        }
        expect(computeVolume(next.sketch).cells[a]).toBe(1);
        const views = projectBlocks(next);
        for (const direction of sides) {
            expect(views[direction].inks).toEqual([side === direction ? 51 : 1]);
        }
        const restored = editProjection(next, views[side], { action: 'Face', points: [0], ink: 1 });
        expect(restored).toEqual(single);
    }
});
it('records separate paints on the same corner, then removes those paints with the block', () => {
    const front = editProjection(item, projectBlocks(item).Front, { action: 'Face', points: [1], ink: 2 });
    if (typeof front === 'string') {
        throw new Error(front);
    }
    const right = editProjection(front, projectBlocks(front).Right, { action: 'Face', points: [0], ink: 4 });
    if (typeof right === 'string') {
        throw new Error(right);
    }
    const views = projectBlocks(right);
    expect(views.Front.inks[1]).toBe(2);
    expect(views.Right.inks[0]).toBe(4);
    expect(views.Top.inks[3]).toBe(1);
    const removed = editProjection(right, views.Top, { action: 'Remove', points: [3], ink: 2 });
    if (typeof removed === 'string') {
        throw new Error(removed);
    }
    expect(removed.sketch.faceInks).toBeUndefined();
});
