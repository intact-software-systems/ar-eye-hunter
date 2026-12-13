import { expect, it } from 'vitest';
import { remapPull, sculptStroke, type BlockStroke } from '../../../../apps/fjordfall/src/drawing/block-stroke.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { AREA, computeVolume, createSketch, GRID_SIZE } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const at = 12 * GRID_SIZE + 7;
const sketch = {
    ...createSketch(),
    depth: 3,
    grid: Array.from({ length: AREA }, (_, i) => i % 64 >= 7 && i % 64 <= 13 && i >= 12 * 64 && i < 17 * 64 ? 1 : 0)
};
const paint: BlockStroke = { tool: 'Paint', shape: 'Brush', size: 1, mirror: 'Off', ink: 4, hits: [{ block: at, face: 4 }] };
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
    expect(remapPull(item, pulled, paint.hits[0].face).camera?.block).toBe(at + AREA);
});
it('grows two outside layers for mirrored pulls and refuses growth past the depth limit', () => {
    const stroke = { ...paint, tool: 'Add', shape: 'Pull', mirror: 'Depth' } as const;
    const next = sculptStroke(sketch, stroke);
    expect(typeof next === 'string' ? next : next.depth).toBe(5);
    expect(sculptStroke({ ...sketch, depth: 15 }, stroke)).toMatch(/depth/i);
});
