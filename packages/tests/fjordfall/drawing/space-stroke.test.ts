import { expect, it } from 'vitest';

import {
    adjacentCell,
    AREA,
    computeVolume,
    createSketch
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { computeSpaceStroke } from '../../../../apps/fjordfall/src/drawing/sculpt/space/grid-stroke.ts';
import { spaceGuide } from '../../../../apps/fjordfall/src/drawing/sculpt/space/space-guide.ts';
import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import { projectBlocks, resolveDrawingSide } from '../../../../apps/fjordfall/src/layers/projection/block-projections.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const centre = 2080;
const sketch = createSketch();
const base = { ...createObject(createWorld('bay'), 'horn', { x: 0, z: 0 }), sketch: { ...sketch, grid: sketch.grid.map((_, i) => i === centre ? 4 : 0) } };
const anchor = centre + 5 * AREA;
const address = (z: number, row: number) => row * 16 + z;

function guide(item: WorldObject = base, axis: 'Up' | 'Across' = 'Up', start = anchor) {
    const result = spaceGuide({ item, block: start, axis });
    if (typeof result === 'string') {
        throw Error(result);
    }
    return result;
}
function draw(points: number[], plane = guide()) {
    const result = computeSpaceStroke(plane, points);
    if (typeof result === 'string') {
        throw Error(result);
    }
    expect(result.sketch.grid).toBe(plane.item.sketch.grid);
    return computeVolume(result.sketch);
}
it.each(['Up', 'Across'] as const)('extends the visible anchor colour in the %s plane without repainting the block', (axis) => {
    const item = { ...base, forward: 1, sketch: { ...base.sketch, faceInks: { [anchor * 6 + 5]: 6 } } };
    const drawing = projectBlocks(item)[resolveDrawingSide(item.forward)];
    expect(drawing.inks).toEqual([6]);
    const plane = guide(item, axis, drawing.blocks[0]);
    const next = draw([address(5, 7), address(15, 7)], plane);
    for (let z = 5; z <= 15; z++) {
        expect(next.cells[plane.blocks[address(z, 7)]]).toBe(drawing.inks[0]);
    }
    expect(next.cells[anchor]).toBe(4);
    expect(next.faceInks).toEqual(item.sketch.faceInks);
});

it('connects a curved diagonal horn by faces and adds only its occupied layers', () => {
    const volume = draw([address(7, 8), address(10, 5), address(8, 1)]);
    expect(volume.cells[centre - 7 * 64 + 8 * AREA]).toBe(4);
    expect(volume.cells[centre + 10 * AREA]).toBe(0);
    expect(volume.cells[centre - 3 * 64 + 10 * AREA]).toBe(4);
    expect(volume.maxZ).toBe(10);
    const reached = new Set([anchor]);
    for (const block of reached) {
        for (let face = 0; face < 6; face++) {
            const neighbour = adjacentCell(block, face);
            if (volume.cells[neighbour]) {
                reached.add(neighbour);
            }
        }
    }
    expect(reached.size).toBe(volume.count);
});
it('uses a fixed horizontal section, returns to the model without repainting and preserves unrelated marks', () => {
    const item = { ...base, sketch: { ...base.sketch, overrides: { [anchor + 4]: 5 }, faceInks: { [centre * 6 + 4]: 6 } } };
    const next = draw([address(11, 8), address(11, 12), address(5, 12)], guide(item, 'Across'));
    expect(next.cells[centre + 4 + 11 * AREA]).toBe(4);
    expect(next.cells[anchor + 4]).toBe(5);
    expect(next.cells[anchor + 2 + AREA]).toBe(0);
    expect(next.faceInks).toEqual(item.sketch.faceInks);
});
it('allows a full-depth edge stroke without clipping, shifting or wrapping', () => {
    const item = { ...base, sketch: { ...base.sketch, depth: 16 } };
    const plane = guide(item, 'Up', centre + 15 * AREA);
    expect(draw([address(15, 4)], plane).cells[centre + 15 * AREA - 256]).toBe(4);
    for (const path of [[-1], [16 * 17], [0.2], [address(15, 8)]]) {
        expect(typeof computeSpaceStroke(plane, path)).toBe('string');
    }
    expect(spaceGuide({ item: base, block: centre, axis: 'Up' })).toMatch(/visible/i);
    expect(computeSpaceStroke(guide({ ...base, sketch: { ...base.sketch, overrides: { [anchor + AREA]: 4 } } }), [address(7, 8)])).toMatch(/hidden/i);
});
it('protects drawn layers, custom faces, hidden blocks and locked anchors', () => {
    const layer = { ...drawingLayer('horn', 1), locked: true, grid: base.sketch.grid };
    expect(spaceGuide({ item: base, block: anchor, axis: 'Up', source: composeDrawing([layer]) })).toMatch(/layer/i);
    const item = { ...base, sketch: { ...base.sketch, faceInks: { [anchor * 6 + 5]: 3 } } };
    expect(computeSpaceStroke(guide(item), [address(9, 8)])).toMatch(/paint/i);
    const part = createPart({ id: 'pin', blocks: [anchor], name: 'Pin', light: base.light });
    expect(spaceGuide({ item: { ...base, parts: [{ ...part, locked: true }] }, block: anchor, axis: 'Up' })).toMatch(/part/i);
    const hidden = { ...base, parts: [{ ...part, hidden: true }] };
    expect(computeSpaceStroke(guide(hidden, 'Up', anchor - AREA), [address(9, 8)])).toMatch(/part/i);
});
it('anchors both edge windows exactly without wrapping into another row', () => {
    const edge = AREA - 1;
    const corner = { ...base, sketch: { ...base.sketch, grid: base.sketch.grid.map((_, i) => i === edge ? 6 : 0) } };
    const plane = guide(corner, 'Across', edge + 5 * AREA);
    expect(plane.anchor).toBe(address(5, 16));
    const extended = draw([address(15, 16), address(15, 0)], plane);
    expect(extended.cells[edge + 15 * AREA - 16]).toBe(6);
    expect(extended.cells[edge + 14 * AREA - 16]).toBe(0);
    expect(extended.count).toBe(32);
});
it('keeps the eye mount exposed and preserves other camera addresses through growth', () => {
    const faceDesign = { version: 1, style: 'Pair', personality: 'Curious', face: anchor * 6 + 5, tint: 0x334455, flip: false } as const;
    const camera = { block: centre, yaw: 0, pitch: 0 };
    const item = { ...base, faceDesign, camera };
    expect(computeSpaceStroke(guide(item), [address(7, 8)])).toMatch(/face/i);
    const next = computeSpaceStroke(guide(item), [address(5, 7), address(7, 7)]);
    expect(next).toMatchObject({ faceDesign, camera, sketch: { depth: 8 } });
});

it.each(['Up', 'Across'] as const)('tapers perpendicular to %s and refuses a path crossing itself', (axis) => {
    const plane = guide(base, axis);
    const result = computeSpaceStroke(plane, [address(11, 8)], 'Taper');
    if (typeof result === 'string') {
        throw Error(result);
    }
    const { cells } = computeVolume(result.sketch);
    const step = axis === 'Up' ? 1 : 64;
    expect(cells[anchor + AREA + step]).toBe(4);
    expect(cells[anchor + AREA - step]).toBe(4);
    expect(cells[anchor + 6 * AREA + step]).toBe(0);
    expect(cells[anchor + 6 * AREA]).toBe(4);
    expect(computeSpaceStroke(plane, [address(9, 8), address(9, 6), address(7, 6), address(7, 9)], 'Taper')).toMatch(/cross/i);
});

it('rejects an overflowing ribbon and checks contacts away from its centre line', () => {
    const edge = AREA - 1;
    const corner = { ...base, sketch: { ...base.sketch, grid: base.sketch.grid.map((_, i) => i === edge ? 6 : 0) } };
    const plane = guide(corner, 'Across', edge + 5 * AREA);
    expect(computeSpaceStroke(plane, [address(9, 16)], 'Ribbon')).toMatch(/edge/);
    const part = createPart({ id: 'pin', blocks: [anchor + 1], name: 'Pin', light: base.light });
    const item = { ...base, parts: [{ ...part, locked: true }], sketch: { ...base.sketch, overrides: { [anchor + 1]: 4 } } };
    expect(computeSpaceStroke(guide(item), [address(9, 8)], 'Ribbon')).toMatch(/part/);
});
