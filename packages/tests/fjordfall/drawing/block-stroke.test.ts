import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import {
    AREA,
    computeVolume,
    createSketch,
    GRID_SIZE
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    remapPull,
    sculptFootprint,
    sculptStroke,
    type BlockStroke
} from '../../../../apps/fjordfall/src/drawing/sculpt/block-stroke.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const at = 12 * GRID_SIZE + 7;
const sketch = {
    ...createSketch(),
    depth: 3,
    grid: Array.from({ length: AREA }, (_, i) => i % 64 >= 7 && i % 64 <= 13 && i >= 12 * 64 && i < 17 * 64 ? 1 : 0)
};
const paint: BlockStroke = { tool: 'Paint', strength: 1, shape: 'Brush', size: 1, mirror: 'Off', ink: 4, hits: [{ block: at, face: 4 }] };
function edit(options: Partial<BlockStroke>) {
    const result = sculptStroke(sketch, { ...paint, ...options });
    if (typeof result === 'string') {
        throw new Error(result);
    }
    return computeVolume(result);
}

it.each(['Brush', 'Fill', 'Push'] as const)('uses only the visible trout surface for %s behind a hidden block', (shape) => {
    const source = createTrout();
    const block = source.grid.findIndex(Boolean);
    const hits = [{ block: AREA + block, face: 4 }];
    const result = sculptStroke(source, { ...paint, shape, hits }, [{ hidden: true, blocks: [block] }]);
    if (typeof result === 'string') {
        throw new Error(result);
    }
    expect(result.overrides).toEqual({ [AREA + block]: shape === 'Push' ? 0 : paint.ink });
    expect(computeVolume(result).cells[block]).toBe(source.grid[block]);
});

it.each(['Fill', 'Push', 'Pull'] as const)('ignores a %s stroke whose seed is covered or absent', (shape) => {
    const covered = [{ block: AREA + at, face: 4 }];
    const absent = [{ block: 0, face: 4 }];
    expect(sculptStroke(sketch, { ...paint, shape, hits: covered })).toBe(sketch);
    expect(sculptStroke(sketch, { ...paint, shape, hits: absent })).toBe(sketch);
});

it('interpolates a line on the selected layer without painting through the reverse face', () => {
    const { cells } = edit({ shape: 'Line', hits: [{ block: at, face: 4 }, { block: at + 6, face: 4 }] });
    expect(Array.from(cells.slice(at, at + 7))).toEqual(Array(7).fill(4));
    expect(cells[at + AREA]).toBe(1);
});
it('paints a rectangle on the side and mirrors on the occupied width', () => {
    const { cells } = edit({ shape: 'Rectangle', mirror: 'Width', hits: [{ block: at, face: 0 }, { block: at + AREA * 2 + 128, face: 0 }] });
    expect(cells.filter((value) => value === 4)).toHaveLength(16);
    expect(cells[at + 6 + AREA + 64]).toBe(1);
});
it('clips a large brush to the surface and mirrors across depth', () => {
    expect(edit({ size: 3, mirror: 'Depth' }).cells.filter((value) => value === 4)).toHaveLength(8);
});
it('fills a connected colour without crossing an ink boundary or tunnel', () => {
    const grid = sketch.grid.map((value, index) => index % 64 === 9 && value ? 2 : value);
    const result = sculptStroke({ ...sketch, grid }, { ...paint, shape: 'Fill' });
    expect(typeof result === 'string' ? result : computeVolume(result).cells.filter((value) => value === 4).length).toBe(10);
});
it('pulls out a connected face one layer and pushes only the exposed plane inward', () => {
    const hits = [{ block: at, face: 0 }];
    expect(edit({ shape: 'Pull', hits }).count).toBe(120);
    expect(edit({ shape: 'Push', hits }).count).toBe(90);
});
it('refuses an out-of-depth extrusion and the last block removal', () => {
    expect(sculptStroke(sketch, { ...paint, tool: 'Add' })).toMatch(/depth/i);
    const grid = sketch.grid.map((_, index) => Number(index === at));
    expect(sculptStroke({ ...sketch, depth: 1, grid }, { ...paint, tool: 'Remove' })).toMatch(/block/i);
});

it('pulls the outer front without duplicating a disconnected column or losing the original camera anchor', () => {
    const grid: number[] = sketch.grid.slice();
    grid[0] = 4;
    const source = { ...sketch, grid };
    const pulled = sculptStroke(source, { ...paint, tool: 'Add', shape: 'Pull' });
    if (typeof pulled === 'string') {
        throw new Error(pulled);
    }
    const volume = computeVolume(pulled);
    expect(pulled.depth).toBe(4);
    expect(volume.cells[0]).toBe(0);
    expect(volume.cells[AREA]).toBe(4);
    expect(volume.cells[at]).toBe(1);
    expect(volume.count).toBe(143);
    const item = { ...createObject(createWorld('boat'), 'test', { x: 0, z: 0 }), sketch: source, camera: { block: at, yaw: 0, pitch: 0 } };
    expect(remapPull(item, pulled, paint).camera?.block).toBe(at + AREA);
});
it('grows two outside layers for mirrored pulls and refuses growth past the depth limit', () => {
    const stroke = { ...paint, tool: 'Add', shape: 'Pull', mirror: 'Depth' } as const;
    const next = sculptStroke(sketch, stroke);
    expect(typeof next === 'string' ? next : next.depth).toBe(5);
    expect(sculptStroke({ ...sketch, depth: 15 }, stroke)).toMatch(/depth/i);
});

it('raises just the brushed column on both depth faces without shifting its camera off the model', () => {
    const stroke: BlockStroke = { ...paint, tool: 'Add', shape: 'Raise', strength: 2, mirror: 'Depth' };
    const next = sculptStroke(sketch, stroke);
    if (typeof next === 'string') {
        throw new Error(next);
    }
    expect(next.depth).toBe(7);
    const { cells, count } = computeVolume(next);
    expect(count).toBe(109);
    expect(cells[at]).toBe(1);
    expect(cells[at + 1]).toBe(0);
    expect(cells[at + 6 * AREA]).toBe(1);
    const item = { ...createObject(createWorld('boat'), 'test', { x: 0, z: 0 }), sketch, camera: { block: at, yaw: 0, pitch: 0 } };
    expect(remapPull(item, next, stroke).camera?.block).toBe(at + 2 * AREA);
});
it('grows only the back when pulling two layers, and preserves the anchor at the front', () => {
    const stroke: BlockStroke = { ...paint, tool: 'Add', shape: 'Pull', strength: 2, hits: [{ block: at + 2 * AREA, face: 5 }] };
    const next = sculptStroke(sketch, stroke);
    if (typeof next === 'string') {
        throw new Error(next);
    }
    expect(next.depth).toBe(5);
    const item = { ...createObject(createWorld('boat'), 'test', { x: 0, z: 0 }), sketch, camera: { block: at, yaw: 0, pitch: 0 } };
    expect(remapPull(item, next, stroke).camera?.block).toBe(at);
    expect(computeVolume(next).count).toBe(175);
});
it('lowers a continuous path once per column, stops at air and mirrors it across the occupied width', () => {
    const hits = [{ block: at, face: 4 }, { block: at + 2, face: 4 }, { block: at, face: 4 }];
    const stroke: BlockStroke = { ...paint, tool: 'Remove', shape: 'Lower', strength: 2, mirror: 'Width', hits };
    const { cells, count } = edit(stroke);
    expect(count).toBe(93);
    expect(cells[at + AREA + 1]).toBe(0);
    expect(cells[at + AREA + 3]).toBe(1);
    const gap = sculptStroke({ ...sketch, overrides: { [at + AREA]: 0 } }, { ...stroke, strength: 3 });
    if (typeof gap === 'string') {
        throw new Error(gap);
    }
    expect(computeVolume(gap).cells[at + AREA * 2]).toBe(1);
});
it('carves a rounded channel with a deeper centre and leaves corners alone', () => {
    const block = at + 2 + 2 * GRID_SIZE;
    const { cells, count } = edit({ shape: 'Carve', tool: 'Remove', strength: 2, size: 3, hits: [{ block, face: 4 }] });
    expect(count).toBe(99);
    expect(cells[block + AREA]).toBe(0);
    expect(cells[block + 1 + AREA]).toBe(1);
    expect(cells[block + 1 + GRID_SIZE]).toBe(1);
});
it('flattens to the first touched surface and smooths a pit from its original neighbours', () => {
    const source = { ...sketch, overrides: { [at + 1]: 0, [at + 1 + AREA]: 0 } };
    for (const shape of ['Smooth', 'Flatten'] as const) {
        const hits = shape === 'Flatten' ? [{ block: at, face: 4 }, { block: at + 1 + AREA * 2, face: 4 }] : [{ block: at + 1 + AREA * 2, face: 4 }];
        const next = sculptStroke(source, { ...paint, shape, hits, strength: 1 });
        if (typeof next === 'string') {
            throw new Error(next);
        }
        expect(computeVolume(next).cells[at + 1 + AREA]).toBe(1);
        expect(computeVolume(next).cells[at + 1]).toBe(0);
    }
});
it('raises on a side face and atomically refuses overgrowth and empty models', () => {
    const hits = [{ block: at, face: 0 }];
    expect(edit({ shape: 'Raise', tool: 'Add', hits, strength: 3 }).cells[at - 3]).toBe(1);
    expect(sculptStroke({ ...sketch, depth: 15 }, { ...paint, shape: 'Raise', tool: 'Add', strength: 2 })).toMatch(/depth/i);
    expect(sculptStroke(sketch, { ...paint, shape: 'Push', tool: 'Remove', strength: 3 })).toMatch(/block/i);
});

it('sculpts the tapped inside ledge of a hollow object without touching the outside skin', () => {
    const source = { ...sketch, overrides: { [at + AREA]: 0 } };
    const next = sculptStroke(source, { ...paint, tool: 'Remove', shape: 'Lower', hits: [{ block: at + 2 * AREA, face: 4 }] });
    if (typeof next === 'string') {
        throw new Error(next);
    }
    const { cells } = computeVolume(next);
    expect(cells[at]).toBe(1);
    expect(cells[at + 2 * AREA]).toBe(0);
});
it('keeps both original surface colours when raising a mirrored pair', () => {
    const source = { ...sketch, overrides: { [at + 6]: 3 } };
    const next = sculptStroke(source, { ...paint, tool: 'Add', shape: 'Raise', mirror: 'Width' });
    if (typeof next === 'string') {
        throw new Error(next);
    }
    const { cells } = computeVolume(next);
    expect(cells[at]).toBe(1);
    expect(cells[at + 6]).toBe(3);
});
it('does not raise through hidden parts', () => {
    const source = { ...sketch, overrides: { [at]: 3 } };
    const next = sculptStroke(source, { ...paint, tool: 'Add', shape: 'Raise', hits: [{ block: at + AREA, face: 4 }] }, [{ hidden: true, blocks: [at] }]);
    expect(next).toBe(source);
});

it.each(['Raise', 'Puff'] as const)('keeps %s and its footprint off the empty side of an asymmetric drawing', (shape) => {
    const mirror = at + 6;
    const grid = sketch.grid.map((_, i) => i === at || i === mirror + 3 * GRID_SIZE ? 3 : 0);
    const source = { ...sketch, grid };
    const hits = [{ block: at + 2 * AREA, face: 5 }];
    const stroke: BlockStroke = { ...paint, tool: 'Add', shape, mirror: 'Width', hits };
    const result = sculptStroke(source, stroke);
    if (typeof result === 'string') {
        throw new Error(result);
    }
    const { cells } = computeVolume(result);
    expect(cells[at + 3 * AREA]).toBe(3);
    expect(cells[mirror + 3 * AREA]).toBe(0);
    expect(sculptFootprint(stroke, computeVolume(source))).toEqual(hits);
});

it('lowers only exposed mirrored faces, leaving buried and hidden blocks untouched', () => {
    const source = { ...sketch, overrides: { [at]: 0, [at + 1]: 0, [at + 5]: 0 } };
    const hidden = at + 5 + AREA;
    const buried = at + 6 + AREA;
    const parts = [{ hidden: true, blocks: [hidden] }];
    const hits = [{ block: at + AREA, face: 4 }, { block: at + 1 + AREA, face: 4 }];
    const stroke: BlockStroke = { ...paint, tool: 'Remove', shape: 'Lower', mirror: 'Width', hits };
    const result = sculptStroke(source, stroke, parts);
    if (typeof result === 'string') {
        throw new Error(result);
    }
    const { cells } = computeVolume(result);
    expect([cells[at + AREA], cells[at + 1 + AREA]]).toEqual([0, 0]);
    expect([cells[buried], cells[hidden]]).toEqual([1, 1]);
    expect(sculptFootprint(stroke, computeVolume(source), parts)).toEqual(hits);
});

const pair = {
    ...createSketch(),
    depth: 2,
    grid: sketch.grid.map((_, i) => i === 1050 || i === 1054 ? 3 : 0)
};
const hiddenRight = [{ hidden: true, blocks: [1054] }];

it.each(['Remove', 'Paint'] as const)('protects a hidden mirror from precise %s strokes', (tool) => {
    const stroke: BlockStroke = { ...paint, tool, mirror: 'Width', hits: [{ block: 1050, face: 4 }] };
    const result = sculptStroke(pair, stroke, hiddenRight);
    if (typeof result === 'string') {
        throw new Error(result);
    }
    const { cells } = computeVolume(result);
    expect(cells[1050]).toBe(tool === 'Remove' ? 0 : 4);
    expect(cells[1054]).toBe(3);
});

it.each([5146, 5150])('shows only physically possible growth when pulling from %i', (block) => {
    const source = { ...pair, overrides: { 1050: 0 } };
    const stroke: BlockStroke = { ...paint, tool: 'Add', shape: 'Raise', mirror: 'Width', hits: [{ block, face: 4 }] };
    const result = sculptStroke(source, stroke, hiddenRight);
    if (typeof result === 'string') {
        throw new Error(result);
    }
    expect(computeVolume(result).cells).toEqual(computeVolume(pair).cells);
    expect(sculptFootprint(stroke, computeVolume(source), hiddenRight)).toEqual([{ block: 5146, face: 4 }]);
});
