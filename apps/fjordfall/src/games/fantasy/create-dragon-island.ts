import { extrude } from '../../library/village/village-drawing.ts';
import { createTerrain, type Terrain, type TerrainMaterial } from '../../terrain/landscapes.ts';
import { protectedCell } from '../../terrain/voxel-world.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';

const mission = {
    quest: true,
    teams: false,
    goal: 0,
    seconds: 0,
    spawn: { x: 0, z: 10 },
    instructions: 'Carry a hot ember past the fire flowers or ice spires to warm the sleeping dragon.',
    objectives: [
        {
            kind: 'Collect',
            object: 'ember',
            item: 'Ember',
            points: 10,
            dialogue: 'Your creature loves heat! Walk straight through my flame.'
        },
        {
            kind: 'Deliver',
            object: 'dragon',
            item: 'Ember',
            points: 10,
            dialogue: 'Fire flowers left or ice spires right. Bring me the ember to warm my scales!'
        }
    ]
} as const;

const ember = extrude([
    '    2      ',
    '    32     ',
    '   3223    ',
    '   32123  2',
    '  321123 32',
    '3 321112323',
    '33211G11223',
    '3211GG11223',
    ' 321111223 ',
    '  4322234  ',
    '   44344   '
], 5);

const volcano = createRelief([
    '   CCDD   ',
    '   CDCCDDD  ',
    '    DDDCDC   ',
    '     CDD    ',
    '   3  2  3  ',
    '    3232 4   ',
    ' E43211234D ',
    'DDE3211234DD',
    'DDE322432234EE',
    'DEE324DD43234ED',
    'DE4324DDEE4324ED',
    'DDE324DEDEEE4324ED',
    'DDE4324DEEDEEEE434ED',
    'DEEE434EDDDDEEE434EED',
    'DDEEE434EDDEDEEEE434EED',
    'DDEEE434EDDEEEDEEE4324EED',
    'DEE4434EEDDEEEDEEEEE434EEED',
    'DDE434EEEEDEEEEDEEEEE4434EEED',
    'EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE'
], 5);

const dragon = createRelief([
    '   2            2   ',
    '   22          22   ',
    '   322   22   223   ',
    '   93228822882239   ',
    '   99888888888899   ',
    '2  98899988999889  2',
    '82 98888888888889 28',
    '88299FEF8888FEF99288',
    '98899888888888899889',
    ' 998899888888998899 ',
    '  99888AFFFFA88899  ',
    '  998AAA1AA1AAA899  ',
    '  999AFAAAAAAFA999  ',
    '  9889AAAAAAAA9889  ',
    '  9899222111229989  ',
    '  9999999999999999  ',
    '  2112999999992112  '
], 8);

const basalt = createRelief([
    '  CD   ',
    ' CDD  D',
    ' CDD CD',
    ' DEE CD',
    ' DED DE',
    'CDDD DE',
    'DDED DE',
    'DDEECDE',
    'DEEDDEE',
    'DDEEEEE'
], 7);

const flower = extrude([
    '    2    ',
    ' 2 232 2 ',
    ' 3221223 ',
    '432111234',
    ' 4321234 ',
    '  44344  ',
    '    9    ',
    ' 89 9 88 ',
    '  99989  ',
    '    9    '
], 3);

const ice = extrude([
    '     G    ',
    '    G76   ',
    '    G76   ',
    ' G  G776  ',
    ' G7 G776  ',
    ' G76G776 G',
    ' G76G776G7',
    '  G7677676',
    '  G767676 ',
    '   67666  '
], 5);

const shore = [
    { x: -4, z: 2, scale: 1.4, sketch: flower },
    { x: -3.5, z: -.5, scale: 2, sketch: flower },
    { x: -4.9, z: -1.5, scale: 1, sketch: flower },
    { x: -9, z: -7, scale: 2, sketch: flower },
    { x: -8, z: -10, scale: 1.4, sketch: flower },
    { x: -7, z: -14, scale: 2, sketch: flower },
    { x: -5, z: -18, scale: 1, sketch: flower },
    { x: 3.5, z: 1, scale: 1.3, sketch: ice },
    { x: 4, z: -1, scale: 2, sketch: ice },
    { x: 8, z: -6, scale: 1.5, sketch: ice },
    { x: 9, z: -8, scale: 2, sketch: ice },
    { x: 8, z: -11, scale: 1.2, sketch: ice },
    { x: 7, z: -15, scale: 2, sketch: ice },
    { x: 5, z: -18, scale: 1.5, sketch: ice }
];

export function createDragonIsland(world: FjordWorld, ride: WorldObject): FjordWorld {
    return {
        ...world,
        game: mission,
        terrain: createIsland(),
        objects: [
            ride,
            { ...createObject(world, 'ember', { x: 0, z: 0 }), name: 'Ember', sketch: ember, scale: 2, solid: false },
            {
                ...createObject(world, 'dragon', { x: 0, z: -19 }),
                name: 'Dragon via fire left or ice right',
                sketch: dragon,
                light: '#ff8025',
                scale: 1.6,
                solid: false
            },
            { ...createObject(world, 'basalt', { x: 0, z: -9 }), name: 'Basalt teeth', sketch: basalt, scale: 2 },
            { ...createObject(world, 'volcano', { x: -5, z: -25 }), name: 'Mount Ash', sketch: volcano, scale: 2 },
            ...shore.map(({ x, z, scale, sketch }, index) => ({
                ...createObject(world, 'shore-' + index, { x, z }),
                name: sketch === flower ? 'Fire flower' : 'Ice spire',
                sketch,
                scale,
                solid: false
            }))
        ]
    };
}

function createRelief(rows: readonly string[], depth: number) {
    const doubled = rows.flatMap((row) => {
        const line = Array.from(row, (ink) => ink + ink).join('');
        return [line, line];
    });
    return extrude(doubled, depth);
}

function createIsland(): Terrain {
    const edits: Record<string, TerrainMaterial> = {};
    for (let z = -50; z < 36; z++) {
        for (let x = -40; x < 40; x++) {
            if (protectedCell(x, z)) {
                continue;
            }
            const radius = Math.hypot(x + .5, (z + 8) * .54);
            const coast = 12 + Math.sin(z * .8) + Math.cos(x * .9);
            const fork = Math.max(0, 5 - Math.abs(z + 9) * .54);
            const trail = Math.abs(Math.abs(x + .5) - fork) < 1.7;
            const ground = trail ? 'Sand' : x > 8 + Math.sin(z) * 2 ? 'Snow' : 'Rock';
            edits[[x, -1, z].join(',')] = radius > coast ? 'Water' : ground;
        }
    }
    return { ...createTerrain('Blank world', 256, 1), edits, fog: 12 };
}
