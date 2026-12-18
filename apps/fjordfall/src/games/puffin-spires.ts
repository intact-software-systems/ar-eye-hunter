import { setAbility } from '../abilities/ability.ts';
import { starter } from '../drawing/guide/starters.ts';
import { SELF } from '../rules/object-rule.ts';
import type { Terrain, TerrainMaterial } from '../terrain/landscapes.ts';
import { createObject, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';

function snowShelf(terrain: Terrain) {
    const edits: Record<string, TerrainMaterial> = { ...terrain.edits };
    for (let x = 22; x <= 40; x++) {
        for (let z = 0; z <= 19; z++) {
            const radius = Math.hypot(x - 31, z - 10);
            if (radius > 9.4) {
                continue;
            }
            // A level approach between the signal arches and the landing shelf.
            const north = Math.max(Math.abs(x - 33), Math.abs(z - 8));
            const south = Math.max(Math.abs(x - 36), Math.abs(z - 17));
            const launch = z >= 12 && z <= 15 && x <= 32;
            const level = launch ? 1 : z === 10 || z === 11 ? 0 : Math.max(0, 4 - north, 8 - 4 * south);
            for (let y = -1; y < level - 1; y++) {
                edits[[x, y, z].join(',')] = 'Rock';
            }
            edits[[x, level - 1, z].join(',')] = launch && x <= 26 ? 'Wood' : level > 0 ? 'Snow' : 'Rock';
        }
    }
    return { ...terrain, edits };
}

function signal(world: FjordWorld, home: boolean): WorldObject {
    const id = home ? 'harbour-light' : 'puffin-spires';
    const target = home ? 'puffin-spires' : 'harbour-light';
    const roof = ['     R', '    RYR', '   RYWYR', '  RYYYYYR', ' NNNNNNNNN', 'NNWWYYYYWNN', ' NNNNNNNNN'];
    const posts = Array<string>(11).fill(' N       N');
    return {
        ...createObject(world, id, { x: home ? 10 : 24, z: 10 }),
        name: home ? 'Harbour light' : 'Puffin Spires',
        sketch: { ...starter([...roof, ...posts]), depth: 5 },
        turns: 1,
        solid: false,
        rules: [{
            id: 'signal',
            trigger: 'Interact',
            actions: [
                { kind: 'Flash lights', target: SELF },
                { kind: 'Play sound', target: SELF, sound: 'Bell' },
                { kind: 'Flash lights', target }
            ]
        }]
    };
}

export function puffinSpires(world: FjordWorld): FjordWorld {
    const glider = setAbility(
        {
            ...createObject(world, 'cliff-glider', { x: 25, z: 14 }),
            name: 'Cliff glider',
            forward: 1,
            sketch: {
                ...starter([
                    '          Y',
                    '        YYY',
                    ' NNNNNNNYYR',
                    'WWWRRWWWWRR',
                    ' NNNNYNNNN',
                    '     YYY',
                    '      YYY'
                ]),
                depth: 12
            }
        },
        'Fly',
        true
    );
    return {
        ...world,
        terrain: snowShelf(world.terrain!),
        objects: [...world.objects, signal(world, true), signal(world, false), glider]
    };
}
