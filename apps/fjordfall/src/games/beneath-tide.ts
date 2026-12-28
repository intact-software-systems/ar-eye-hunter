import { setAbility } from '../abilities/ability.ts';
import { starter, starterPatterns } from '../drawing/guide/starters.ts';
import { SELF } from '../rules/object-rule.ts';
import { baseLevel, type Terrain, type TerrainMaterial } from '../terrain/landscapes.ts';
import { createObject, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';
import { reefArt } from './fantasy/create-deep-blue.ts';

function pearlCourt(terrain: Terrain) {
    const edits: Record<string, TerrainMaterial> = { ...terrain.edits };
    // Leave open water down the middle. The east stair and the palace share a dry seabed.
    for (let z = -27; z >= -44; z--) {
        for (let x = -4; x <= 3; x++) {
            const channel = x < 1 && z > -42;
            const shelf = channel && z < -36;
            const floor = channel ? shelf ? -2 : -5 : Math.max(-5, Math.min(0, z + 28));
            const top = Math.max(0, baseLevel(terrain, x, z));
            for (let y = floor; y < top; y++) {
                edits[[x, y, z].join(',')] = channel && y < 0 ? 'Water' : 'Air';
            }
            const stairs = !channel && z > -42;
            edits[[x, floor - 1, z].join(',')] = shelf ? 'Rock' : stairs && x !== 2 ? 'Wood' : 'Sand';
        }
    }
    return { ...terrain, edits };
}

function palace(world: FjordWorld): WorldObject[] {
    const welcome = [
        { kind: 'Flash lights', target: SELF },
        { kind: 'Flash lights', target: 'pearl-palace' },
        { kind: 'Play sound', sound: 'Bell', target: SELF }
    ] as const;
    const towers = [
        { id: 'pearl-palace', x: 0, z: -43.5, scale: 1.63 },
        { id: 'west-turret', x: -2.5, z: -42.7, scale: 1.4 },
        { id: 'east-turret', x: 2.5, z: -42.7, scale: 1.4 }
    ];
    const garden = [
        { name: 'Sea fan', x: -3, z: -41.6, sketch: reefArt.coral },
        { name: 'Ribbon kelp', x: 3, z: -41.6, sketch: reefArt.kelp }
    ];
    return [
        ...towers.map(({ id, x, z, scale }) => ({
            ...createObject(world, id, { x, z }),
            name: 'Pearl palace',
            sketch: reefArt.tower,
            scale,
            solid: false
        })),
        ...garden.map(({ name, x, z, sketch }, index) => ({
            ...createObject(world, 'court-' + index, { x, z }),
            name,
            sketch,
            solid: false
        })),
        {
            ...createObject(world, 'pearl-shell', { x: 0, z: -38.4 }),
            name: 'Pearl shell',
            sketch: reefArt.scallop,
            height: .2,
            scale: .5,
            solid: false
        },
        {
            ...createObject(world, 'royal-pearl', { x: 0, z: -38.4 }),
            name: 'Royal pearl',
            sketch: reefArt.pearl,
            height: .55,
            scale: .5,
            solid: false,
            rules: [
                { id: 'welcome', trigger: 'Proximity', radius: 4, actions: welcome },
                { id: 'replay', trigger: 'Interact', actions: welcome }
            ]
        }
    ];
}

function rail(world: FjordWorld, side: boolean) {
    // Mark the drop into the dry court. A swimmer can turn back even at full speed.
    const point = side ? { x: .8, z: -32.1 } : { x: -1.5, z: -35.9 };
    const sketch = starter(['YWWWWWWWWWWWWWWY', 'BN  BN  BN  BN B']);
    return {
        ...createObject(world, side ? 'stair-rail' : 'court-rail', point),
        name: 'Pearl rail',
        sketch: { ...sketch, depth: 1 },
        scale: side ? 1.5 : 1.04,
        turns: side ? 1 : 0
    };
}

export function beneathTide(world: FjordWorld): FjordWorld {
    const gate = {
        ...createObject(world, 'court-gate', { x: 2, z: -27.6 }),
        name: 'Dry stairs',
        sketch: { ...starter(starterPatterns.Door), depth: 3 },
        scale: .65
    };
    const boat = {
        ...createObject(world, 'pearl-boat', { x: -2.4, z: -28.5 }),
        name: 'Pearl boat',
        sketch: { ...starter(starterPatterns.Boat), depth: 16 },
        scale: .5
    };
    return {
        ...world,
        terrain: pearlCourt(world.terrain!),
        objects: [
            ...world.objects,
            setAbility(gate, 'Open and close', true),
            setAbility(boat, 'Float', true),
            rail(world, false),
            rail(world, true),
            ...palace(world)
        ]
    };
}
