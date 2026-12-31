import { expect, it } from 'vitest';
import { AREA, computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { composeDrawing, drawingLayer, drawOnLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { mergeWorld } from '../../../../apps/fjordfall/src/multiplayer/publication/merge-world.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { openStudioView } from '../../../../apps/fjordfall/src/world/studio-view.ts';
import { previewRevision } from '../../../../apps/fjordfall/src/world/studio/revision-preview.ts';
import { inspectWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('layers');
const grid = Array<number>(AREA).fill(0);
grid[0] = 1;
const base = { ...drawingLayer('body', 1), grid };
const detail = { ...drawingLayer('eye', 2), grid: grid.map((ink) => ink * 3), depth: 2 };
const sketch = composeDrawing([base, detail]);
const stroke = { tool: 'Pencil', points: [1], ink: 5 } as const;

it('extrudes overlapping colours from the front, back and centre with an inset', () => {
    const column = (direction: 'Front' | 'Back' | 'Centre', offset: number) => {
        const model = composeDrawing([base, { ...detail, direction, offset }]);
        const { cells } = computeVolume(model);
        return Array.from({ length: model.depth }, (_, z) => cells[z * AREA]);
    };
    expect(column('Front', 0)).toEqual([1, 1, 1, 1, 3, 3]);
    expect(column('Back', 1)).toEqual([1, 3, 3, 1, 1, 1]);
    expect(column('Centre', 0)).toEqual([1, 1, 3, 3, 1, 1]);
    expect(column('Centre', 1)).toEqual([1, 1, 1, 3, 3, 1]);
    expect(column('Centre', -1)).toEqual([1, 3, 3, 1, 1, 1]);
    expect(sketch.grid[0]).toBe(3);
    expect(computeVolume(composeDrawing([{ ...base, visible: false }, detail])).count).toBe(2);
});
it('edits only the active layer, reveals lower ink when erasing, and respects locks and visibility', () => {
    const erased = drawOnLayer(sketch, 'eye', { ...stroke, tool: 'Eraser', points: [0] });
    expect(erased.grid[0]).toBe(1);
    expect(erased.layers?.[0]).toBe(base);
    for (const layer of [{ ...detail, locked: true }, { ...detail, visible: false }]) {
        const drawing = composeDrawing([base, layer]);
        expect(drawOnLayer(drawing, 'eye', stroke)).toBe(drawing);
    }
    expect(drawOnLayer(sketch, 'missing', stroke)).toBe(sketch);
});
it('round trips layers in world files and gives placed creations only their baked blocks', () => {
    const saved = inspectWorld(JSON.parse(JSON.stringify({ ...world, sketch }))).world!;
    expect(saved.sketch).toEqual(sketch);
    const item = createObject(saved, 'creation', { x: 0, z: 8 });
    expect(item.sketch).not.toHaveProperty('layers');
    expect(computeVolume(item.sketch)).toEqual(computeVolume(sketch));
    for (const layers of [[base, base], [base, { ...detail, depth: 16, offset: 2 }], [base, { ...detail, locked: 1 }], Array(9).fill(base)]) {
        expect(inspectWorld(JSON.parse(JSON.stringify({ ...world, sketch: { ...sketch, layers } }))).world).toBeUndefined();
    }
    expect(inspectWorld({ ...world, sketch: { ...sketch, overrides: {} } }).world).toBeUndefined();
});
it('merges concurrent strokes by source layer even when they overlap on the canvas', () => {
    const start = { ...world, sketch };
    const a = { ...world, sketch: drawOnLayer(sketch, 'body', stroke) };
    const b = { ...world, sketch: drawOnLayer(sketch, 'eye', { ...stroke, ink: 2 }) };
    const merged = mergeWorld(start, a, b).right!;
    expect(merged.sketch.layers?.map((l) => l.grid[1])).toEqual([5, 2]);
    expect(merged.sketch.grid[1]).toBe(2);
    const locked = { ...world, sketch: composeDrawing([base, { ...detail, locked: true }]) };
    expect(mergeWorld(start, locked, b).left).toMatch(/edited/);
});
it('rebuilds the layer depth on redraw while preserving unrelated sculpt edits and reporting collisions', () => {
    const draft = createObject({ ...world, sketch }, 'fish', { x: 0, z: 8 });
    const sculpted = { ...draft, sketch: { ...draft.sketch, overrides: { ...draft.sketch.overrides, 0: 4, 1: 6 } } };
    const change = composeDrawing([base, { ...detail, direction: 'Back', depth: 3 }]);
    const edit = previewRevision({ ...openStudioView({ ...world, sketch: change }), draft: sculpted, draftSource: sketch }, sculpted, change);
    expect(edit.after.sketch).not.toHaveProperty('layers');
    const { cells } = computeVolume(edit.after.sketch);
    expect([cells[0], cells[1], cells[AREA], cells[5 * AREA]]).toEqual([3, 6, 3, 1]);
    expect(edit.destructive).toBe(true);
    expect(edit.details.join(' ')).toMatch(/1 block edit/);
});

it('keeps hidden and blank layers from separating front and back faces or changing the placed depth', () => {
    const back = { ...base, direction: 'Back' as const };
    const empty = { ...drawingLayer('empty', 3), depth: 16 };
    const hidden = { ...base, id: 'spare', depth: 15, visible: false };
    const drawing = composeDrawing([back, detail, hidden, empty]);
    expect(drawing.depth).toBe(6);
    expect(computeVolume(drawing).count).toBe(6);
    expect(drawing.layers).toHaveLength(4);
});
it('reports a depth change in the workshop that would be discarded by new layers', () => {
    const original = { ...world, sketch: { ...world.sketch, grid } };
    const item = createObject(original, 'trout', { x: 0, z: 8 });
    const deeper = { ...item, sketch: { ...item.sketch, depth: 10 } };
    const edit = previewRevision({ ...openStudioView({ ...world, sketch }), draft: deeper, draftSource: original.sketch }, deeper, sketch);
    expect(edit.destructive).toBe(true);
    expect(edit.details.join(' ')).toMatch(/10 to 6/);
});
