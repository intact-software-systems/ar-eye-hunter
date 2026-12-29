import { defaults } from '../abilities/ability.ts';
import {
    computeSize,
    computeVolume,
    type Sketch
} from '../drawing/extrusion.ts';
import { extrude } from '../library/village/village-drawing.ts';
import type { TerrainMaterial } from '../terrain/landscapes.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../world/fjord-world.ts';

const hull = extrude([
    '     33           44',
    '    4DD4         4D4',
    '   333333333    4D4',
    '  3DDD4D4DDD3333D44',
    ' 3DGFDD4DDDDDDDD4',
    ' 3DDDD4D4DDDDDD4',
    ' GGGGGGGGGG4444',
    '   GGGGGGGG'
], 8);

export const wheel = extrude(['  4  ', ' 444 ', '44G44', ' 444 ', '  4  ', '  C  ', ' CCC '], 3);

export function whaleCabin(world: FjordWorld, edits: Record<string, TerrainMaterial>, heart?: Sketch): WorldObject[] {
    // Align the right-hand exit with the helm, even for full-width drawings.
    const engine = heart ?? wheel;
    const engineX = -8.4 - computeSize(computeVolume(engine), .5).width / 2;
    for (let x = -13; x <= -5; x++) {
        for (let z = -2; z <= 8; z++) {
            edits[[x, -1, z].join(',')] = 'Wood';
            if (!((x === -9 || x === Math.floor(engineX)) && z === 6 || x === -8 && z === -1 || x === -6 && z === -1)) {
                edits[[x, 4, z].join(',')] = 'Wood';
            }
            if (x === -13 || x === -5 || z === -2 || z === 8) {
                for (let y = 0; y < 4; y++) {
                    if (y !== 1 || z !== 4) {
                        edits[[x, y, z].join(',')] = 'Wood';
                    }
                }
            }
        }
    }
    return [
        {
            ...createObject(world, 'whale', { x: 0, z: 7 }),
            name: 'Whale · touch for cabin',
            sketch: hull,
            scale: 1.6,
            abilities: { ...defaults, enabled: ['Drive', 'Float', 'Teleport'], destination: 'heart' }
        },
        {
            ...createObject(world, 'heart', { x: engineX, z: 6 }),
            name: 'Engine heart',
            sketch: engine,
            scale: .5,
            solid: false
        },
        {
            ...createObject(world, 'helm', { x: -8, z: -.5 }),
            name: 'Back to whale',
            sketch: wheel,
            scale: 2,
            abilities: { ...defaults, enabled: ['Teleport'], destination: 'whale' }
        },
        {
            ...createObject(world, 'exit', { x: -6, z: -.5 }),
            name: 'Return to shore',
            sketch: wheel,
            scale: 2,
            abilities: { ...defaults, enabled: ['Teleport'], destination: 'dock' }
        },
        { ...createObject(world, 'dock', { x: -3.5, z: 9.5 }), name: 'Dock', sketch: wheel }
    ];
}
