import { expect, it } from 'vitest';

import {
    createObject,
    createWorld,
    type FaceDesign
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const pair: FaceDesign = { version: 1, face: 5, style: 'Pair', personality: 'Curious', tint: 0x55aaff, flip: false };

function importIssues(faceDesign: FaceDesign) {
    const world = createWorld('bay');
    const sketch = { ...world.sketch, depth: 1, grid: world.sketch.grid.with(0, 1) };
    const item = { ...createObject(world, 'dot', { x: 0, z: 0 }), sketch, faceDesign };
    return validateWorld({ ...world, objects: [item] });
}

it('rejects positions left behind by a removed feature even with other details present', () => {
    const positions = { mouth: { x: 2, y: 1 }, nose: { x: -10, y: 0 } };
    const face = { ...pair, nose: 'Button', positions } as const;
    expect(importIssues({ ...face, mouth: 'Smile' })).toEqual([]);
    expect(importIssues(face)).not.toEqual([]);
});

it('accepts a reset feature only when its position is cleared', () => {
    const face = { ...pair, brows: 'Soft' } as const;
    expect(importIssues(face)).toEqual([]);
    expect(importIssues({ ...face, positions: { brows: { x: 0, y: 0 } } })).not.toEqual([]);
});

it('allows one offset eye on a pair, a single lens and only supported eye settings', () => {
    const settings = { gaze: 'Up', eyeDepth: 'Flat', highlight: 'Twin' } as const;
    const positions = { leftEye: { x: -1, y: 2 } };
    expect(importIssues({ ...pair, ...settings, positions })).toEqual([]);
    expect(importIssues({ ...pair, ...settings, style: 'Lens' })).toEqual([]);
    expect(importIssues({ ...pair, ...settings, style: 'Lid' })).not.toEqual([]);
    expect(importIssues({ ...pair, positions, style: 'Eye' })).not.toEqual([]);
    expect(importIssues({ ...pair, positions: { rightEye: { x: 11, y: 0 } } })).not.toEqual([]);
    expect(importIssues({ ...pair, gaze: 'Wild' as FaceDesign['gaze'] })).not.toEqual([]);
});
