import { expect, it } from 'vitest';

import { createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { movingPart } from '../../../../apps/fjordfall/src/parts/moving-part.ts';
import { createPart, validateParts } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const grid = createSketch().grid.map((_, i) => [0, 1, 2, 3, 9].includes(i) ? 1 : 0);
const item = { ...createObject(createWorld('world'), 'pot', { x: 0, z: 5 }), sketch: { ...createSketch(), grid, depth: 1 } };
const selection = createPart({ id: 'handle', name: 'Handle', blocks: [1, 2, 3], light: item.light });

it.each([['Ear', 14], ['Beak', 10], ['Fin', 24], ['Tail', 32]] as const)('swings a connected %s around the joined end', (kind, range) => {
    const part = movingPart(item, selection, kind);
    if (typeof part === 'string') {
        throw Error(part);
    }
    expect(part).toMatchObject({ name: 'Handle', pivot: 1, axis: 'z', ability: 'Automatic', blocks: [1, 2, 3] });
    expect(part.clip?.keys.map((key) => key.rotation[2])).toEqual([0, range, 0, -range, 0]);
    expect(validateParts({ ...item, parts: [part] })).toEqual([]);
    expect(selection.clip).toBeUndefined();
});

it('requires a central axle for a wheel', () => {
    expect(movingPart(item, selection, 'Wheel')).toMatch(/centre/);
    const mounted = { ...item, sketch: { ...item.sketch, depth: 2 } };
    expect(movingPart(mounted, selection, 'Wheel')).toMatchObject({ pivot: 2, clip: { name: 'Spin' } });
});

it('rejects loose pieces and competing motion or face mounts', () => {
    expect(movingPart(item, { ...selection, blocks: [9] }, 'Fin')).toMatch(/touch/);
    expect(movingPart(item, { ...selection, blocks: [1, 9] }, 'Fin')).toMatch(/touch/);
    expect(movingPart({ ...item, parts: [{ ...selection, id: 'other' }] }, selection, 'Fin')).toMatch(/only one part/);
    const faceDesign = { version: 1, face: 11, tint: 0, style: 'Eye', flip: false, personality: 'Curious' } as const;
    expect(movingPart({ ...item, faceDesign }, selection, 'Fin')).toMatch(/face/);
});

it('rejects a wheel supported only from the side, including a one-cell mark', () => {
    expect(movingPart(item, { ...selection, blocks: [1] }, 'Wheel')).toMatch(/centre/);
});
