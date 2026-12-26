import { extrude } from '../../library/village/village-drawing.ts';
import { createTerrain, type Terrain, type TerrainMaterial } from '../../terrain/landscapes.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';
import { createPassage } from './create-passage.ts';

const mission = {
    quest: true,
    teams: false,
    goal: 0,
    seconds: 0,
    spawn: { x: 20, z: 10 },
    instructions: 'Light both lamps and wake the Heart Tree. Follow the mushrooms or the fireflies.',
    objectives: [
        {
            kind: 'Checkpoint',
            object: 'dusk-lamp',
            item: '',
            points: 10,
            dialogue: 'Take your lantern straight ahead to light the first lamp.'
        },
        {
            kind: 'Checkpoint',
            object: 'dawn-lamp',
            item: '',
            points: 10,
            dialogue: 'Mushrooms left or fireflies right! Light the second lamp beyond the pine.'
        },
        {
            kind: 'Finish',
            object: 'heart-tree',
            item: '',
            points: 10,
            dialogue: 'Bring your light to the heart in my trunk to wake me up!'
        }
    ]
} as const;

const lamp = [
    '222',
    '2   2',
    '2   2',
    'DDDDD',
    'D22222D',
    'DDDDDDDDD',
    'B71117B',
    'B71117B',
    'B71217B',
    'B72127B',
    'B72227B',
    'B72227B',
    'D33333D',
    'DDDDDDDDD',
    'B222B',
    'BBB',
    'BBB',
    'BBB',
    'DBBBD',
    'DDDDDDD'
];
const lampPair = createPassage(lamp, 6);

const heart = createTree([
    '88888',
    '88888999',
    '58888888999',
    '  888888888889999  ',
    ' 8888999988888899999 ',
    '88899999889999888599',
    '88999999889999999999',
    '    9999B9999B999999    ',
    '  8889  BB99BB  88889  ',
    '88888999 BB9BB 8899999',
    '89998999 BBBBB 9989999',
    ' 99 B99B BBBBB B99B 99 ',
    '    BB  BBBDBBB  BB    ',
    '     BBBBBBDBBBBBB     ',
    '      DBBBBBBBBBD      ',
    'DBBBBBD',
    'DBBBBBD',
    'DB2B2BD',
    'D21112D',
    'D21112D',
    'DB212BD',
    'DBB2BBD',
    'DBBBBBD',
    'DBBBBBBDD',
    'DBBDDDBBBBD',
    'DBBBD  DDDBBBBD',
    'DBBD   BBD   DBBBBD'
]);

const pine = createTree([
    '8',
    '89',
    '899',
    '899',
    '88999',
    '8999999',
    '99999',
    '899',
    '88999',
    '8899999',
    '889999999',
    '99999999999',
    '99999',
    '8999999',
    '889999999',
    '88899999999',
    '8889999999999',
    '999999999999999',
    '999999999',
    'BBD',
    'BBD',
    'BBD',
    'BBBD',
    'DBBBDD'
]);

const mushrooms = extrude([
    '     7777    ',
    '    778877   ',
    '   78888777  ',
    '  7888788887 ',
    ' 788788887887',
    ' 666666666666',
    '  5555555555 ',
    '      11C    ',
    ' 555  11C    ',
    '57555 11C    ',
    '66666 11C  89',
    '  1   11C 89 ',
    ' 81  911C99  '
], 4);

const fireflies = extrude([
    '         2      ',
    '   1            ',
    '                ',
    '              2 ',
    '       1        ',
    '      121       ',
    '       1        ',
    '2               ',
    '            2   ',
    '    2           '
], 1);

const pines = [
    [20, -9, 2],
    [15, 6, 1.6],
    [25, 6, 1.3],
    [13, 1, 2],
    [27, 1, 1.6],
    [9, -3, 1.5],
    [31, -3, 2],
    [8, -8, 2],
    [32, -8, 1.7],
    [9, -12, 1.4],
    [31, -12, 2],
    [10, -17, 2],
    [30, -17, 1.45],
    [14, -19, 1.35],
    [26.6, -19, 2],
    [11, -23, 2],
    [29, -23, 1.7],
    [13, -27, 1.5],
    [27, -27, 1.6],
    [16, -30, 2],
    [23, -30, 2],
    [20, -33, 1.7]
];

const caps = [
    [18, 4.5, .75],
    [17.2, 3.4, 1.35],
    [16.4, 2.4, .65],
    [17, .95, .8],
    [15, -2, 1.4],
    [12, -5, 1.1],
    [11.2, -7, .65],
    [16, -10, 1],
    [12.3, -12, 1.5],
    [13, -13.5, .85],
    [15, -16, 1.2],
    [17.5, -19, .8],
    [16, -22, 1.5],
    [23, -23, .85]
];

const swarms = [
    [22, 4, .65],
    [23.3, 2.6, 1.5],
    [22.75, -.6, .85],
    [25, -2.3, 1.65],
    [27, -4, .5],
    [28, -6, 1.4],
    [29, -9, 1.75],
    [24, -10.7, .7],
    [27.8, -13, 1.2],
    [26, -14, .75],
    [24.8, -16.4, 1.55],
    [23, -17.1, .6],
    [24, -21, 1.1],
    [17.3, -23, 1.65]
];

export function createEnchantedForest(world: FjordWorld, ride: WorldObject): FjordWorld {
    const lamps = [
        { id: 'dusk-lamp', name: 'Dusk lamp', z: 0 },
        { id: 'dawn-lamp', name: 'Dawn lamp via mushrooms left or fireflies right', z: -18 }
    ];
    return {
        ...world,
        game: mission,
        terrain: createTrails(),
        objects: [
            { ...ride, x: 20, z: 7 },
            ...lamps.map(({ id, name, z }) => ({
                ...createObject(world, id, { x: 20, z }),
                name,
                sketch: lampPair,
                scale: 1.4,
                solid: false,
                light: '#ffbd47'
            })),
            {
                ...createObject(world, 'heart-tree', { x: 20, z: -25 }),
                name: 'Heart Tree',
                sketch: heart,
                scale: 2,
                light: '#ffbd47',
                solid: false
            },
            ...createGrove(world)
        ]
    };
}

function createGrove(world: FjordWorld): WorldObject[] {
    const objects: WorldObject[] = [];
    for (const [index, [x, z, scale]] of pines.entries()) {
        objects.push({
            ...createObject(world, 'pine-' + index, { x, z }),
            name: 'Midnight pine',
            sketch: pine,
            scale
        });
    }
    for (const [index, [x, z, scale]] of caps.entries()) {
        objects.push({
            ...createObject(world, 'caps-' + index, { x, z }),
            name: 'Moon mushrooms',
            sketch: mushrooms,
            surfaceEffects: { 7: 'Lights', 8: 'Lights' },
            solid: false,
            scale
        });
    }
    for (const [index, [x, z, height]] of swarms.entries()) {
        objects.push({
            ...createObject(world, 'flies-' + index, { x, z }),
            name: 'Fireflies',
            sketch: fireflies,
            surfaceEffects: { 1: 'Lights', 2: 'Lights' },
            solid: false,
            scale: 1.5,
            height
        });
    }
    return objects;
}

function createTree(rows: readonly string[]) {
    const branches = rows.flatMap((row) => {
        const line = Array.from(row, (ink) => ink + ink).join('');
        return [line, line];
    });
    return extrude(branches, 7);
}

function createTrails(): Terrain {
    const edits: Record<string, TerrainMaterial> = {};
    for (let z = -27; z < 11; z++) {
        const fork = Math.max(0, 6 - Math.abs(z + 9.5) * 2 / 3);
        for (let x = 10; x < 30; x++) {
            const edge = Math.abs(Math.abs(x + .5 - 20) - fork);
            if (edge < 1.6) {
                edits[[x, -1, z].join(',')] = 'Sand';
            }
        }
    }
    return { ...createTerrain('Blank world', 256, 1), night: true, fog: 35, edits };
}
