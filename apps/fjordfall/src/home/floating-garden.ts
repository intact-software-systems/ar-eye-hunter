import { defaults } from '../abilities/ability.ts';
import { extrude } from '../library/village/village-drawing.ts';
import { pine } from '../terrain/archipelago-shore.ts';
import type { TerrainMaterial } from '../terrain/landscapes.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../world/fjord-world.ts';
import { wheel } from './whale-cabin.ts';

export function floatingGarden(world: FjordWorld, edits: Record<string, TerrainMaterial>): WorldObject[] {
    for (let x = 3; x <= 10; x++) {
        for (let z = -5; z <= 3; z++) {
            if (x >= 5 || z >= -2) {
                edits[[x, 4, z].join(',')] = x === 5 || x === 7 ? 'Wood' : 'Grass';
            }
            if (x >= 5 && x <= 7) {
                edits[[x, -1, z].join(',')] = 'Road';
            }
            if (x === 3 && z === 0 || x === 9 && (z === 0 || z === -3)) {
                for (let y = 1; y <= 3; y++) {
                    edits[[x, y, z].join(',')] = y === 3 ? 'Wood' : 'Leaves';
                }
                for (const side of [-1, 1]) {
                    edits[[x + side, 2, z].join(',')] = 'Leaves';
                }
                pine(edits, { x, z, base: 5 });
            }
        }
    }
    return [
        {
            ...createObject(world, 'sky-glider', { x: 4, z: 7.5 }),
            name: 'Garden glider',
            sketch: extrude([
                '       44',
                '    46888864',
                '  468888888864',
                ' 48888GGGG88884',
                '  468888888864',
                '    46CCCC64',
                '     GGGGGG'
            ], 6),
            scale: 1.5,
            abilities: { ...defaults, enabled: ['Fly'] }
        },
        {
            ...createObject(world, 'garden-lamp', { x: 7.2, z: 4.7 }),
            solid: false,
            name: 'Flip path',
            sketch: wheel,
            scale: 2,
            abilities: { ...defaults, enabled: ['Light up'] }
        }
    ];
}
