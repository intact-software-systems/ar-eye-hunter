import { expect, it } from 'vitest';

import { computeStroke } from '../../../../apps/fjordfall/src/drawing/board/stroke.ts';
import {
    adjacentCell,
    AREA,
    computeVolume,
    createSketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { firstShape } from '../../../../apps/fjordfall/src/drawing/forms/first-shape.ts';
import { computeSilhouette, type SilhouetteEdit } from '../../../../apps/fjordfall/src/drawing/sculpt/silhouette/silhouette.ts';
import { drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const base = createObject(createWorld('boat'), 'mug', { x: 0, z: 0 });
const centre = 32 * 64 + 32;
function drawing(width: number, height: number): WorldObject {
    const sketch = createSketch();
    const grid = sketch.grid.map((_, i) => Math.abs(i % 64 - 32) <= width && Math.abs(Math.floor(i / 64) - 32) <= height ? 3 : 0);
    return { ...base, sketch: { ...sketch, grid } };
}
function edited(item: WorldObject, edit: SilhouetteEdit) {
    const result = computeSilhouette(item, edit);
    if (typeof result === 'string') {
        throw Error(result);
    }
    expect(result.sketch.grid).toBe(item.sketch.grid);
    return computeVolume(result.sketch);
}
function connected(cells: Uint8Array, start: number) {
    const seen = new Set([start]);
    for (const block of seen) {
        for (let side = 0; side < 6; side++) {
            const next = adjacentCell(block, side);
            if (cells[next]) {
                seen.add(next);
            }
        }
    }
    return seen;
}

it('raises only the connected ridge on a rounded first shape, leaving a same-colour eye alone', () => {
    const grid = base.sketch.grid.map<number>((_, i) => Math.hypot(i % 64 - 32, Math.floor(i / 64) - 32) <= 14 ? 3 : 0);
    const ridge = [centre + 13, centre + 14];
    for (const pixel of [...ridge, centre]) {
        grid[pixel] = 2;
    }
    const flat = { ...createSketch(), grid };
    const sketch = firstShape(flat, flat);
    expect(sketch.depth).toBe(16);
    const before = computeVolume(sketch);
    const raised = edited({ ...base, sketch }, { tool: 'Raise patch', size: 3, points: [ridge[0]] });
    const expected = before.cells.slice();
    for (const pixel of ridge) {
        const top = before.cells.findLastIndex((ink, i) => !!ink && i % AREA === pixel);
        for (let step = 1; step <= 3; step++) {
            expected[top + step * AREA] = 2;
        }
    }
    expect(raised.count).toBe(before.count + 6);
    expect(raised.cells).toEqual(expected);
});

it('grows a flat patch into new layers without thickening nearby marks or burying face paint', () => {
    const item = drawing(1, 1);
    const sketch = { ...item.sketch, overrides: { [centre + 5 * AREA]: 2 } };
    const edit: SilhouetteEdit = { tool: 'Raise patch', size: 5, points: [centre] };
    const { cells, count } = edited({ ...item, sketch }, edit);
    expect(count).toBe(9 * 6 + 5);
    expect(cells[centre + 10 * AREA]).toBe(2);
    const faceInks = { [(centre + 5 * AREA) * 6 + 5]: 4 };
    expect(computeSilhouette({ ...item, sketch: { ...sketch, faceInks } }, edit)).toMatch(/paint/);
    expect(computeSilhouette(item, { ...edit, points: [0] })).toMatch(/colour/);
});

it('keeps a locked patch intact and stops at the last available depth', () => {
    const item = drawing(1, 1);
    const edit: SilhouetteEdit = { tool: 'Raise patch', size: 15, points: [centre] };
    const layer = { ...drawingLayer('layer', 1), locked: true, grid: item.sketch.grid };
    expect(computeSilhouette(item, edit, { ...item.sketch, layers: [layer] })).toMatch(/Unlock/);
    expect(edited(item, edit).count).toBe(9 * 16);
    const full = { ...item, sketch: { ...item.sketch, depth: 16 } };
    expect(computeSilhouette(full, edit)).toMatch(/full depth/);
});

it('punches a circular through hole and cuts a path across every edited depth', () => {
    const mug = drawing(6, 7);
    const punched = edited(mug, { tool: 'Punch', points: [centre], size: 5 });
    expect(punched.count).toBe((13 * 15 - 13) * 6);
    expect(punched.cells[centre + 2 + 2 * 64]).toBe(3);
    expect(punched.cells[centre + 5 * AREA]).toBe(0);
    const cut = edited(mug, { tool: 'Cut', size: 1, points: [centre - 7, centre + 7] });
    expect(cut.count).toBe(13 * 14 * 6);
});
it('joins a thin curved handle between different depths with face contacts and no interior fill', () => {
    const a = centre - 6 * 64, b = centre + 6 * 64;
    const item = { ...base, sketch: { ...createSketch(), overrides: { [a]: 2, [b + 5 * AREA]: 3 } } };
    const { cells, count } = edited(item, { tool: 'Join', size: 1, points: [a, a + 7, centre + 10, b + 7, b] });
    expect(connected(cells, a).size).toBe(count);
    expect(cells[b + 5 * AREA]).toBe(3);
    expect(cells[centre + 5]).toBe(0);
    expect(count).toBeGreaterThan(25);
});
it('stretches a sculpted column along a diagonal without overwriting nearby paint', () => {
    const source = drawing(0, 0);
    const item = { ...source, sketch: { ...source.sketch, overrides: { [centre + AREA]: 4, [centre + 5 * AREA]: 0, [centre + 1]: 2 } } };
    const end = centre + 5 * 65;
    const { cells, count } = edited(item, { tool: 'Stretch', size: 1, points: [centre, end] });
    expect(cells[end + AREA]).toBe(4);
    expect(cells[end + 5 * AREA]).toBe(0);
    expect(cells[centre + 1]).toBe(2);
    expect(connected(cells, centre).size).toBe(count);
});
it('curls a one-pixel tail from a fixed base and keeps each depth connected', () => {
    const item = drawing(11, 0);
    const tip = centre + 11;
    const end = tip - 7 * 64 - 4;
    const { cells, count } = edited(item, { tool: 'Bend', size: 9, points: [tip, end] });
    expect(cells[tip]).toBe(0);
    expect(cells[end + 5 * AREA]).toBe(3);
    expect(cells[centre + 1]).toBe(3);
    expect(connected(cells, centre).size).toBe(count);
    expect(cells[centre + 5 - 64]).toBe(3);
});
it('pinches a waist without splitting the body or shrinking the ends', () => {
    const { cells, count } = edited(drawing(3, 10), { tool: 'Pinch', size: 9, points: [centre] });
    expect(cells[centre + 3]).toBe(0);
    expect(cells[centre + 3 + 8 * 64]).toBe(3);
    expect(connected(cells, centre).size).toBe(count);
});
it('refuses loss of marks or camera, bad joins, empty results and clipped extensions', () => {
    const item = drawing(2, 2);
    const cut: SilhouetteEdit = { tool: 'Cut', points: [centre], size: 1 };
    const marked = { ...item, sketch: { ...item.sketch, faceInks: { [centre * 6 + 4]: 4 } } };
    expect(computeSilhouette(marked, cut)).toMatch(/paint|mark/i);
    expect(computeSilhouette({ ...item, camera: { block: centre, yaw: 0, pitch: 0 } }, cut)).toMatch(/camera/i);
    expect(computeSilhouette(item, { ...cut, tool: 'Join', points: [centre, 0] })).toMatch(/end|paint/i);
    expect(computeSilhouette(item, { ...cut, size: 15 })).toMatch(/block/i);
    expect(computeSilhouette(item, { tool: 'Stretch', size: 3, points: [centre, 0] })).toMatch(/grid|edge/i);
});

it('leaves a detached coloured stripe across an air gap untouched when pinching a waist', () => {
    const item = drawing(1, 1);
    const grid = item.sketch.grid.slice();
    grid.fill(4, centre + 64 * 3 - 4, centre + 64 * 3 + 5);
    const { cells } = edited({ ...item, sketch: { ...item.sketch, grid } }, { tool: 'Pinch', size: 15, points: [centre] });
    expect(cells[centre + 64 * 3 + 4]).toBe(4);
});

it('does not pull hidden paint out of its layer or join to an invisible endpoint', () => {
    const source = drawing(0, 0);
    const hidden = { id: 'eye', name: 'Eye', hidden: true, locked: false, pivot: centre, axis: 'x' as const, travel: 1, light: '', ability: 'Manual' as const };
    const points = [centre, centre + 3];
    const sketch = { ...source.sketch, overrides: { [centre + 3]: 2 } };
    const item = { ...source, sketch, parts: [{ ...hidden, blocks: [centre, centre + 3] }] };
    const patch = { ...hidden, blocks: [centre + 5 * AREA] };
    const edit: SilhouetteEdit = { tool: 'Raise patch', size: 3, points: [centre] };
    expect(computeSilhouette({ ...item, parts: [patch] }, edit)).toMatch(/hidden/);
    expect(computeSilhouette({ ...item, parts: [{ ...patch, hidden: false }] }, edit)).toMatch(/moving/);
    expect(computeSilhouette(item, { tool: 'Join', points, size: 1 })).toMatch(/end|paint/i);
    const { cells } = edited(item, { tool: 'Stretch', points, size: 1 });
    expect(cells[centre + 1]).toBe(0);
    expect(cells[centre + 1 + AREA]).toBe(3);
    expect(cells[centre + 3]).toBe(2);
});

it('refuses to cover exposed face paint or remove a protected pivot', () => {
    const source = drawing(0, 0);
    const marked = { ...source, sketch: { ...source.sketch, faceInks: { [centre * 6 + 1]: 4 } } };
    expect(computeSilhouette(marked, { tool: 'Stretch', size: 1, points: [centre, centre + 1] })).toMatch(/paint/i);
    const part = {
        id: 'tail',
        name: 'Tail',
        hidden: false,
        locked: true,
        pivot: centre,
        blocks: [centre],
        axis: 'x' as const,
        travel: 1,
        light: '',
        ability: 'Manual' as const
    };
    const item = { ...drawing(1, 1), parts: [part] };
    expect(computeSilhouette(item, { tool: 'Punch', size: 1, points: [centre] })).toMatch(/Tail/);
});

it('keeps a bend connected when its endpoints land on opposite edges of consecutive rows', () => {
    const source = { ...base, sketch: { ...createSketch(), depth: 1, overrides: { 126: 1, 127: 1 } } };
    const { cells } = edited(source, { tool: 'Bend', size: 1, points: [126, 128] });
    expect(connected(cells, 127).has(128)).toBe(true);
});

it('curves a diagonal line gradually and keeps its moved tip joined at every depth', () => {
    const sketch = createSketch();
    const grid = computeStroke(sketch.grid, { tool: 'Line', ink: 3, points: [1430, 2080] });
    const source = { ...base, sketch: { ...sketch, grid } };
    const { cells } = edited(source, { tool: 'Bend', size: 9, points: [2080, 2087] });
    for (let layer = 0; layer < 6; layer++) {
        const plane = cells.slice(layer * AREA, (layer + 1) * AREA);
        expect(plane[2087]).toBe(3);
        expect(plane[2015]).toBe(0);
        expect(connected(plane, 2087).has(2080 - 7 * 65)).toBe(true);
        expect(Array.from(plane.slice(0, 1561))).toEqual(grid.slice(0, 1561));
    }
});

it('leaves unrelated depth planes and separated marks still when bending a tip', () => {
    const sketch = { ...createSketch(), overrides: { [centre]: 3, [centre + 65 + AREA]: 2, [centre + 2]: 4 } };
    const { cells, count } = edited({ ...base, sketch }, { tool: 'Bend', size: 9, points: [centre, centre - 6] });
    expect(count).toBe(3);
    expect([cells[centre - 6], cells[centre + 65 + AREA], cells[centre + 2]]).toEqual([3, 2, 4]);
});

it('leaves a neighbouring stripe untouched when its projection meets the waist across a depth gap', () => {
    const overrides: Record<number, number> = {};
    for (let row = 26; row <= 38; row++) {
        overrides[row * 64 + 32] = 3;
        overrides[row * 64 + 33 + 5 * AREA] = 4;
    }
    const item = { ...base, sketch: { ...createSketch(), overrides } };
    expect(computeSilhouette(item, { tool: 'Pinch', size: 9, points: [centre] })).toBe(item);
});

it('follows shared depth at the last layer but stops at the next break in a pinch ray', () => {
    const overrides: Record<number, number> = {};
    for (let row = 26; row <= 38; row++) {
        const pixel = row * 64 + 32;
        overrides[pixel] = 2;
        overrides[pixel + 15 * AREA] = 3;
        overrides[pixel + 1 + 15 * AREA] = 4;
        overrides[pixel + 2] = 5;
    }
    const item = { ...base, sketch: { ...createSketch(), depth: 16, overrides } };
    const { cells } = edited(item, { tool: 'Pinch', size: 9, points: [centre] });
    expect(cells[centre + 1 + 15 * AREA]).toBe(0);
    expect(cells[centre + 2]).toBe(5);
});
