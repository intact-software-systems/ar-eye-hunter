import { expect, it } from 'vitest';
import { AREA, computeVolume, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { sculptFootprint, sculptStroke, type BlockStroke } from '../../../../apps/fjordfall/src/drawing/sculpt/block-stroke.ts';

const middle = 32 * 64 + 32;
const grid = createSketch().grid.map((_, i) => Math.abs(i % 64 - 32) <= 7 && Math.abs(Math.floor(i / 64) - 32) <= 7 ? 3 : 0);
const sketch = { ...createSketch(), grid };
const volume = computeVolume(sketch);
const block = middle + 5 * AREA;
const puff: BlockStroke = { tool: 'Add', shape: 'Puff', size: 5, strength: 2, mirror: 'Off', ink: 4, hits: [{ block, face: 5 }] };

it('puffs a round cap in the source colour, raising each covered point only once', () => {
    const stroke = { ...puff, hits: [...puff.hits, ...puff.hits] };
    const changed = sculptStroke(sketch, stroke);
    if (typeof changed === 'string') {
        throw Error(changed);
    }
    const { cells, count } = computeVolume(changed);
    expect(count - volume.count).toBe(22);
    expect(Array.from(cells.slice(block + 2 * AREA - 2, block + 2 * AREA + 3))).toEqual([0, 3, 3, 3, 0]);
    const faces = sculptFootprint(stroke, volume);
    expect(faces).toHaveLength(13);
    for (const hit of faces) {
        expect(cells[hit.block + AREA]).toBe(3);
        expect(hit.face).toBe(5);
    }
});

it.each(['Raise', 'Lower', 'Smooth'] as const)('tracks both faces of a mirrored %s path, including flat smoothing targets', (shape) => {
    const stroke: BlockStroke = {
        ...puff,
        shape,
        tool: shape === 'Lower' ? 'Remove' : 'Add',
        mirror: 'Depth',
        size: 3,
        hits: [{ block, face: 5 }, { block: block + 3, face: 5 }]
    };
    const faces = sculptFootprint(stroke, volume);
    expect(faces).toHaveLength(36);
    expect(faces).toContainEqual({ block: middle + 2, face: 4 });
    expect(faces).toContainEqual({ block: block + 2, face: 5 });
    expect(sculptFootprint(stroke, volume, [{ hidden: true, blocks: [block] }])).toEqual([]);
});

it('mirrors a side puff through its occupied width and clips to the visible top edge', () => {
    const corner = middle - 7 - 7 * 64;
    const stroke: BlockStroke = { ...puff, size: 3, hits: [{ block: corner, face: 0 }], mirror: 'Width' };
    const faces = sculptFootprint(stroke, volume);
    expect(faces).toHaveLength(6);
    expect(faces).toContainEqual({ block: corner + 14 + AREA, face: 1 });
    expect(faces).toContainEqual({ block: corner + 64, face: 0 });
});

it('pinches a pointed tip with one highest block, without bridging a nearby opening', () => {
    const hole = middle + 2;
    const source = { ...sketch, grid: grid.map((ink, i) => i === hole ? 0 : ink) };
    const edited = sculptStroke(source, { ...puff, shape: 'Pinch', strength: 3 });
    if (typeof edited === 'string') {
        throw Error(edited);
    }
    const { cells } = computeVolume(edited);
    expect(Array.from(cells.slice(block + 3 * AREA - 2, block + 3 * AREA + 3))).toEqual([0, 0, 3, 0, 0]);
    expect(Array.from(cells.slice(block + AREA - 2, block + AREA + 3))).toEqual([3, 3, 3, 3, 0]);
});

it.each(['Off', 'Depth'] as const)('leaves a thin raised patch intact when smoothing with mirror %s', (mirror) => {
    const source = {
        ...sketch,
        overrides: {
            [middle + AREA]: 0,
            [middle + 2 * AREA]: 0,
            [middle + 3 * AREA]: 0,
            [middle + 4 * AREA]: 0,
            [block + 1]: 0,
            [block - 1]: 0,
            [block - 64]: 0,
            [block + 64]: 0
        }
    };
    const edited = sculptStroke(source, { ...puff, shape: 'Smooth', size: 1, mirror });
    expect(edited).toEqual(source);
});
