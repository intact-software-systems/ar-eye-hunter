import { defaults } from '../abilities/ability.ts';
import type { Sketch } from '../drawing/extrusion.ts';
import { extrude } from '../library/village/village-drawing.ts';
import { pine } from '../terrain/archipelago-shore.ts';
import { createTerrain, type TerrainMaterial } from '../terrain/landscapes.ts';
import { createObject, createWorld, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';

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
const wheel = extrude(['  4  ', ' 444 ', '44G44', ' 444 ', '  4  ', '  C  ', ' CCC '], 3);

export function secretIslands(id: string, heart?: Sketch) {
    const world = createWorld(id);
    const edits: Record<string, TerrainMaterial> = {};
    for (let x = -3; x < 3; x++) {
        for (let z = -12; z < 8; z++) {
            edits[[x, -1, z].join(',')] = 'Water';
        }
    }
    const objects = [...whaleCabin(world, edits, heart), ...floatingGarden(world, edits)];
    return { ...world, name: 'Secret islands', terrain: { ...createTerrain('Archipelago', 256, 3), edits }, objects };
}

function whaleCabin(world: FjordWorld, edits: Record<string, TerrainMaterial>, heart?: Sketch): WorldObject[] {
    for (let x = -11; x <= -5; x++) {
        for (let z = -2; z <= 8; z++) {
            edits[[x, -1, z].join(',')] = 'Wood';
            if (!(x === -9 && z === 6 || x === -8 && z === -1 || x === -6 && z === 3)) {
                edits[[x, 4, z].join(',')] = 'Wood';
            }
            if (x === -11 || x === -5 || z === -2 || z === 8) {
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
            ...createObject(world, 'heart', { x: -8.5, z: 6 }),
            name: 'Engine heart',
            sketch: heart ?? wheel,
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
            ...createObject(world, 'exit', { x: -6, z: 3 }),
            name: 'Return to shore',
            sketch: wheel,
            scale: 2,
            abilities: { ...defaults, enabled: ['Teleport'], destination: 'dock' }
        },
        { ...createObject(world, 'dock', { x: -3.5, z: 9.5 }), name: 'Dock', sketch: wheel }
    ];
}

function floatingGarden(world: FjordWorld, edits: Record<string, TerrainMaterial>): WorldObject[] {
    for (let x = 3; x <= 10; x++) {
        for (let z = -5; z <= 3; z++) {
            edits[[x, 4, z].join(',')] = x === 5 || x === 7 ? 'Wood' : 'Grass';
            if (x >= 5 && x <= 7) {
                edits[[x, -1, z].join(',')] = 'Road';
            }
            if ((x === 3 || x === 9) && z % 3 === 0 && z < 3) {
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
