import { expect, it } from 'vitest';

import { computeVolume, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createSpaceDrawing } from '../../../../apps/fjordfall/src/drawing/sculpt/space/space-guide.ts';
import { computeSpatialBlocks, drawSpatialStroke } from '../../../../apps/fjordfall/src/drawing/sculpt/space/spatial-stroke.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const centre = 32 * 64 + 32;
const front = centre + 15 * 4096;
const sketch = createSketch();
const item = {
    ...createObject(createWorld('fjord'), 'Squid', { x: 0, z: 0 }),
    sketch: { ...sketch, depth: 16, grid: sketch.grid.map((_, i) => i === centre ? 4 : 0) }
};
const pull = { item, tool: 'Pull', shape: 'Curl', address: front * 6 + 5, points: [front, front + 18] } as const;
const volume = computeVolume(item.sketch);
const { protectedBlock } = createSpaceDrawing(item, undefined);

it('sweeps a rounded taper along every bend from a full-depth face and keeps the anchor colour', () => {
    const points = [front, front + 18, front + 18 - 10 * 64, front + 10 - 10 * 64];
    const result = drawSpatialStroke({ ...pull, points }, protectedBlock);
    if (typeof result === 'string') {
        throw Error(result);
    }
    const { cells, count } = computeVolume(result.sketch);
    const preview = computeSpatialBlocks({ ...pull, points }, volume);
    if (typeof preview === 'string') {
        throw Error(preview);
    }
    expect(count).toBe(16 + [...preview].filter((block) => block % 4096 !== centre).length);
    expect([...preview].every((block) => cells[block] === 4)).toBe(true);
    for (let x = 1; x <= 18; x++) {
        expect(cells[front + x]).toBe(4);
    }
    for (let y = 1; y <= 10; y++) {
        expect(cells[front + 18 - y * 64]).toBe(4);
    }
    expect(cells[front + 10 - 10 * 64]).toBe(4);
    expect(cells[front + 10 - 5 * 64]).toBe(0);
    expect(cells[front + 4 + 2 * 64]).toBe(4);
    expect(cells[front + 4 - 2 * 4096]).toBe(4);
    expect(cells[front + 4 + 2 * 64 - 2 * 4096]).toBe(0);
    expect(cells[front + 10 - 12 * 64]).toBe(0);
    expect(result.surface).toBe(item.surface);
    const straight = computeSpatialBlocks(pull, volume);
    if (typeof straight === 'string') {
        throw Error(straight);
    }
    expect(straight.has(front + 18)).toBe(true);
    expect(straight.has(front + 18 - 5 * 64)).toBe(false);
});

it('samples face paint and refuses taps, empty or mismatched anchors, blocked sources and buried paint', () => {
    const painted = { ...item, sketch: { ...item.sketch, faceInks: { [pull.address]: 6 } } };
    const result = drawSpatialStroke({ ...pull, item: painted }, protectedBlock);
    if (typeof result === 'string') {
        throw Error(result);
    }
    expect(computeVolume(result.sketch).cells[front + 12]).toBe(6);
    expect(result.sketch.faceInks).toEqual(painted.sketch.faceInks);
    for (const points of [[front], [front, front], [front + 1, front + 5], [front, -1]]) {
        expect(typeof drawSpatialStroke({ ...pull, points }, protectedBlock)).toBe('string');
    }
    expect(typeof drawSpatialStroke({ ...pull, address: (front + 1) * 6 + 5, points: [front + 1, front + 5] }, protectedBlock)).toBe('string');
    expect(drawSpatialStroke(pull, (block) => block === front ? 'Locked' : '')).toBe('Locked');
    expect(drawSpatialStroke({ ...pull, item: { ...item, sketch: { ...item.sketch, faceInks: { [front * 6 + 1]: 6 } } } }, protectedBlock)).toMatch(/paint/i);
});

it('keeps attachments with the original material when a rear pull consumes spare depth', () => {
    const pin = centre + 5 * 4096;
    const part = createPart({ id: 'pin', blocks: [pin], name: 'Pin', light: item.light });
    const rear = { ...item, parts: [part], sketch: { ...item.sketch, depth: 6 } };
    const start = centre + 10 * 4096;
    const stroke = { ...pull, item: rear, backRoom: 10, address: centre * 6 + 4, points: [start, start - 5 * 4096] };
    const result = drawSpatialStroke(stroke, createSpaceDrawing(rear, undefined).protectedBlock);
    if (typeof result === 'string') {
        throw Error(result);
    }
    const moved = centre + (result.sketch.depth - 1) * 4096;
    expect(result.parts?.[0]).toMatchObject({ blocks: [moved], pivot: moved });
    expect(result.sketch.depth).toBeGreaterThanOrEqual(11);
    expect(computeVolume(result.sketch).cells[centre]).toBe(4);
    expect(drawSpatialStroke(stroke, (block) => block === centre ? 'Locked' : '')).toBe('Locked');
});

it('rejects a pull with no empty cells and never wraps a taper around the far corner', () => {
    const solid = { ...item, sketch: { ...item.sketch, grid: sketch.grid.map(() => 4) } };
    expect(drawSpatialStroke({ ...pull, item: solid }, protectedBlock)).toMatch(/empty space/i);
    const corner = 65535;
    const cells = computeSpatialBlocks({ ...pull, points: [front, corner] }, volume);
    if (typeof cells === 'string') {
        throw Error(cells);
    }
    expect(cells.has(corner)).toBe(true);
    const reached = new Set([front]);
    for (const block of reached) {
        for (const offset of [-1, 1, -64, 64, -4096, 4096]) {
            if (cells.has(block + offset)) {
                reached.add(block + offset);
            }
        }
    }
    expect(reached).toEqual(cells);
    for (const block of cells) {
        expect(block % 64).toBeGreaterThanOrEqual(30);
        expect(Math.floor(block % 4096 / 64)).toBeGreaterThanOrEqual(30);
        expect(Math.floor(block / 4096)).toBeGreaterThanOrEqual(13);
        expect(block).toBeLessThan(65536);
    }
});

it('asks for movement when a curl stays on its anchor', () => {
    const stationary = { ...pull, points: [front, front] };
    expect(computeSpatialBlocks(stationary, volume)).toMatch(/drag/i);
    expect(drawSpatialStroke(stationary, protectedBlock)).toMatch(/drag/i);
});

it('limits interpolated curl length even with few samples', () => {
    const points = Array.from({ length: 2200 }, (_, i) => i % 2 ? front - 32 : front);
    expect(drawSpatialStroke({ ...pull, points }, protectedBlock)).toMatch(/shorter/i);
});
