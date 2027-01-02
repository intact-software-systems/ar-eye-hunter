import { expect, it } from 'vitest';

import { computeVolume, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { computeSpatialBlocks, drawSpatialStroke } from '../../../../apps/fjordfall/src/drawing/sculpt/space/spatial-stroke.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const centre = 32 * 64 + 32;
const front = centre + 15 * 4096;
const sketch = createSketch();
const item = {
    ...createObject(createWorld('fjord'), 'Box', { x: 0, z: 0 }),
    sketch: { ...sketch, depth: 16, grid: sketch.grid.map((_, i) => i === centre ? 4 : 0), faceInks: { [front * 6 + 5]: 6 } }
};
const pull = { item, tool: 'Pull', shape: 'Cube', address: front * 6 + 5, points: [front, front + 5] } as const;
const unlocked = () => '';

it('pulls a complete cube sideways off full-depth ink using only the final dominant displacement', () => {
    const result = drawSpatialStroke({ ...pull, points: [front, front + 12, front + 5 + 64] }, unlocked);
    if (typeof result === 'string') {
        throw Error(result);
    }
    const { cells, count } = computeVolume(result.sketch);
    expect(count).toBe(16 + 125);
    for (let x = 1; x <= 5; x++) {
        for (let row = -2; row <= 2; row++) {
            for (let z = 0; z < 5; z++) {
                expect(cells[front + x + 64 * row - z * 4096]).toBe(6);
            }
        }
    }
    expect(cells[front]).toBe(4);
    expect(result.sketch.faceInks).toEqual(item.sketch.faceInks);
});

it('keeps a ball rounded at both ends and a cylinder flat on either side of each axis', () => {
    for (const stride of [1, -1, 64, -64, 4096, -4096]) {
        const start = centre + 7 * 4096;
        const single = { ...item, sketch: { ...sketch, depth: 16, overrides: { [start]: 3 } } };
        for (const shape of ['Ball', 'Cylinder'] as const) {
            const result = drawSpatialStroke({ ...pull, shape, item: single, address: start * 6 + 5, points: [start, start + stride * 5] }, unlocked);
            if (typeof result === 'string') {
                throw Error(result);
            }
            const { cells, count } = computeVolume(result.sketch);
            expect(count).toBe(1 + (shape === 'Ball' ? 81 : 105));
            const [a, b] = [1, 64, 4096].filter((step) => step !== Math.abs(stride));
            for (const end of [start + stride, start + stride * 5]) {
                expect(cells[end]).toBe(3);
                expect(cells[end + 2 * a]).toBe(shape === 'Ball' ? 0 : 3);
                expect(cells[end + 2 * a + 2 * b]).toBe(0);
            }
        }
    }
});

it('blocks taps, reversal to the anchor, locked starts, overflow and collisions without partial commits', () => {
    for (const points of [[front], [front, front + 5, front], [front, front + 17], [front, front + 1]]) {
        expect(typeof drawSpatialStroke({ ...pull, points }, unlocked)).toBe('string');
    }
    expect(drawSpatialStroke(pull, (block) => block === front ? 'Locked' : '')).toBe('Locked');
    const edge = front + 28;
    const nearEdge = { ...item, sketch: { ...sketch, depth: 16, overrides: { [edge]: 2, [edge + 1]: 2 } } };
    expect(drawSpatialStroke({ ...pull, item: nearEdge, address: edge * 6 + 5, points: [edge, edge + 3] }, unlocked)).toMatch(/edge|room/i);
    const obstacle = { ...item, sketch: { ...item.sketch, overrides: { [front + 4]: 2 } } };
    expect(drawSpatialStroke({ ...pull, item: obstacle }, unlocked)).toMatch(/paint|space/i);
});

it('will not snap the ball to a disconnected speck when the anchor sits at the depth limit', () => {
    const isolated = { ...item, sketch: { ...sketch, depth: 16, overrides: { [front]: 3, [front - 3 * 4096]: 5 } } };
    expect(drawSpatialStroke({ ...pull, item: isolated, shape: 'Ball' }, unlocked)).toMatch(/attach/);
});

it('rejects empty or malformed solid previews, even with a valid final displacement', () => {
    const volume = computeVolume(item.sketch);
    for (const points of [[], [front, 1.5, front + 3], [front, -1, front + 3], [front, 65536]]) {
        expect(computeSpatialBlocks({ ...pull, points }, volume)).toMatch(/area/i);
    }
    const points = Array<number>(65537).fill(front);
    expect(computeSpatialBlocks({ ...pull, points }, volume)).toMatch(/shorter/i);
    expect(drawSpatialStroke({ ...pull, points }, unlocked)).toMatch(/shorter/i);
});

it('keeps flat ends and open corners at every cylinder size', () => {
    for (let size = 3; size <= 16; size++) {
        const points = [front, front + size];
        const result = drawSpatialStroke({ ...pull, shape: 'Cylinder', points }, unlocked);
        if (typeof result === 'string') {
            throw Error(result);
        }
        const { cells, count } = computeVolume(result.sketch);
        if (size === 3) {
            expect(count).toBe(16 + 3 * 5);
        }
        for (const end of [front + 1, front + size]) {
            const corner = end - Math.floor(size / 2) * 64;
            expect(cells[corner]).toBe(0);
            expect(cells[end]).toBe(6);
            expect(cells[end - (size - 1) * 4096]).toBe(6);
            expect(cells[corner - Math.floor(size / 2) * 4096]).toBe(6);
        }
    }
});
