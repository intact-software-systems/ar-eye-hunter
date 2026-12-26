import { expect, it } from 'vitest';

import { computeVolume, createSketch, resolveFaceInk } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { allowsShape, sculptFootprint, sculptStroke, type BlockStroke } from '../../../../apps/fjordfall/src/drawing/sculpt/block-stroke.ts';

const centre = 2080;
const sketch = { ...createSketch(), depth: 1, grid: Array.from({ length: 4096 }, (_, i) => [centre, centre + 1, centre + 3].includes(i) ? 4 : 0) };
const front = { block: centre, face: 5 };
const edge = { block: centre, face: 2 };
const right = { block: centre + 1, face: 1 };
const wrap: BlockStroke = { shape: 'Wrap', tool: 'Paint', ink: 3, strength: 4, size: 7, mirror: 'Depth', hits: [front, edge, edge, right] };
it('wraps across three visible normals without mirroring through a thin fin', () => {
    expect(allowsShape('Paint', 'Wrap')).toBe(true);
    expect(allowsShape('Remove', 'Wrap')).toBe(false);
    expect(sculptFootprint(wrap, computeVolume(sketch))).toEqual([front, edge, right]);
    const next = sculptStroke(sketch, wrap);
    if (typeof next === 'string') {
        throw Error(next);
    }
    expect(next.grid).toBe(sketch.grid);
    expect(next.overrides).toBe(sketch.overrides);
    expect(next.faceInks).toEqual({ [centre * 6 + 5]: 3, [centre * 6 + 2]: 3, [(centre + 1) * 6 + 1]: 3 });
    expect(resolveFaceInk(computeVolume(next), centre, 4)).toBe(4);
    expect(sculptStroke(next, wrap)).toBe(next);
    expect(sculptStroke(next, { ...wrap, ink: 4 })).toEqual(sketch);
});
it('ignores covered or invalid faces, hidden and locked pieces, and unsampled gaps', () => {
    const parts = [{ hidden: false, locked: true, blocks: [centre + 1] }, { hidden: true, locked: false, blocks: [centre + 3] }];
    const stroke = { ...wrap, hits: [front, { block: centre, face: 1 }, { block: centre, face: 6 }, right, { block: centre + 3, face: 5 }] };
    expect(sculptFootprint(stroke, computeVolume(sketch), parts)).toEqual([front]);
    expect(sculptStroke(sketch, stroke, parts)).toEqual({ ...sketch, faceInks: { [centre * 6 + 5]: 3 } });
    const next = sculptStroke(sketch, { ...wrap, hits: [front, { block: centre + 3, face: 5 }] });
    expect(next).toEqual({ ...sketch, faceInks: { [centre * 6 + 5]: 3, [(centre + 3) * 6 + 5]: 3 } });
});
