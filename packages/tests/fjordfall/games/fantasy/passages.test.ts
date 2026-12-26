import { expect, it } from 'vitest';

import {
    BLOCK_SIZE,
    blockCenter,
    computeVolume
} from '../../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { starter } from '../../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { createAdventure } from '../../../../../apps/fjordfall/src/games/create-adventure.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

it.each(
    [
        { adventure: 'The Enchanted Forest', id: 'dusk-lamp' },
        { adventure: 'The Enchanted Forest', id: 'dawn-lamp' },
        { adventure: 'The Forgotten Valley', id: 'forge' }
    ] as const
)('leaves a three metre lane between the two sides of $id', ({ adventure, id }) => {
    const world = createWorld('passage');
    const source = { ...createObject(world, 'design', { x: 0, z: 0 }), sketch: starter(['Y']) };
    const course = createAdventure({ world, source, power: 'Drive', adventure }).right!;
    const marker = course.objects.find((item) => item.id === id)!;
    const volume = computeVolume(marker.sketch);
    expect(volume.count).toBeGreaterThan(0);
    const unit = BLOCK_SIZE * (marker.scale ?? 1);
    let clearance = Infinity;
    for (const [index, ink] of volume.cells.entries()) {
        if (ink) {
            const [x] = blockCenter(volume, index);
            clearance = Math.min(clearance, (Math.abs(x) - .5) * unit);
        }
    }
    expect(clearance).toBeGreaterThanOrEqual(1.5);
});
