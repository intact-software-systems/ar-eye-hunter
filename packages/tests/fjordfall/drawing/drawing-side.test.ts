import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { projectBlocks, resolveDrawingSide } from '../../../../apps/fjordfall/src/layers/projection/block-projections.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it.each([[0, 'Back'], [1, 'Right'], [2, 'Front'], [3, 'Left']] as const)('finds the original trout drawing with forward %i at %s', (forward, side) => {
    const trout = { ...createObject(createWorld('bay'), 'trout', { x: 0, z: 0 }), sketch: createTrout(), forward };
    const drawingSide = resolveDrawingSide(forward);
    expect(drawingSide).toBe(side);
    const view = projectBlocks(trout)[drawingSide];
    expect(view.face).toBe(5);
    expect(view.blocks.find((block) => block >= 0)).toBe(22047);
});
