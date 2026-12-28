import { extrude } from '../../library/village/village-drawing.ts';
import { createTerrain, type Terrain, type TerrainMaterial } from '../../terrain/landscapes.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';

const mission = {
    quest: true,
    diving: true,
    teams: false,
    goal: 0,
    seconds: 0,
    spawn: { x: 20, z: 10 },
    instructions:
        'Pilot your submarine through the pearl. Take the kelp arch or coral shelf to light the drowned bell tower.',
    objectives: [
        {
            kind: 'Collect',
            object: 'pearl',
            item: 'Pearl',
            points: 10,
            dialogue: 'Steer straight ahead to pick me up!'
        },
        {
            kind: 'Deliver',
            object: 'bell',
            item: 'Pearl',
            points: 10,
            dialogue: 'Kelp arch left or coral shelf right. Bring me the pearl!'
        }
    ]
} as const;

const pearl = extrude([
    '77777',
    '77GGGGG77',
    '7GGGGGGGGG7',
    '7GG11GGGGGGG7',
    '7G111GGGGGGG7',
    '7GG1GGGGGGGGG7',
    '7GGGGGGGGGGGG7',
    '7GGGGGGGGGGG87',
    '7GGGGGGGGG887',
    '7GGGGGGG8887',
    '67788888776',
    '566666665',
    '55555'
], 7);

const tower = createCarving([
    '2',
    '22',
    'E',
    '4E4',
    '44344',
    'E43434E',
    '44E343E44',
    '2444E4E4442',
    '4EEEEEEEEEEE4',
    'D1DDDD2DDDD1D',
    'E1  222  1E',
    'E1 21122 1E',
    'E1 21222 1E',
    'E1 21222 1E',
    'E122222221E',
    'E1   2   1E',
    'EDDCCCCCCCDDE',
    'DCCDCCCDCCD',
    'DCDDDDDDDCD',
    'DCD     DCD',
    'DCD     DCD',
    'DCD     DCD',
    'DDCCD   DCCDD'
]);

const kelp = createCarving([
    '8    ',
    '89   ',
    '89 8 ',
    ' 989 ',
    '  9  ',
    '8 98 ',
    '8898 ',
    ' 99  ',
    '  9 8',
    '  988',
    '  99 ',
    ' 89  ',
    ' 89  ',
    ' 99  ',
    '  9  ',
    ' 999 '
]);
const canopy = createCarving([
    '8   88    8',
    ' 8899988899889  ',
    '  89999989999998988  ',
    ' 88999889  8 99889998 ',
    '8999  9   8      9 8999',
    '99    8          8   99'
]);
const coral = createCarving([
    '      2    ',
    '  2   3  2 ',
    '  3  33  3 ',
    '  33 43 33 ',
    '2  444433  ',
    '33   44   2',
    ' 33  44  33',
    '  44444333 ',
    '    5444   ',
    '     54    ',
    '    5544   '
]);
const crag = createCarving([
    '8',
    '89',
    '989',
    '9CC9',
    '8CCDD9',
    '9DCDDD',
    'DCEDDD',
    'DDDEDDD',
    'DDEEDDD',
    'DDDEEDDD',
    'DDEEDDDD',
    'DEEDDDDD'
]);

const grass = createCarving([
    '  8     ',
    '  8   A ',
    '  98 A 8',
    '8 98 8 8',
    ' 898888 ',
    '  9999  ',
    '  8999  '
]);
const scallop = extrude([
    '  12 1 21  ',
    ' 121212121 ',
    '12121212121',
    '32121212123',
    '322121223',
    '3221223',
    '32223'
], 2);
const pearlGarden = [
    { x: 17.5, z: -.6, sketch: kelp, scale: 1.3 },
    { x: 16.55, z: .35, sketch: kelp, scale: 1 },
    { x: 17.75, z: 1.25, sketch: coral, scale: .75 },
    { x: 18.4, z: 2.2, sketch: grass, scale: .52 },
    { x: 18.3, z: 3, sketch: scallop, scale: .85 },
    { x: 22.85, z: -1, sketch: coral, scale: 1.4 },
    { x: 22.25, z: .3, sketch: kelp, scale: .68 },
    { x: 21.95, z: 1.2, sketch: scallop, scale: 1.1 },
    { x: 22.2, z: 2.3, sketch: grass, scale: .8 },
    { x: 21.75, z: 3.6, sketch: coral, scale: .5 }
];

const ribbons = [
    [10.8, -9, 2],
    [18.4, -9, 2],
    [14, 2, 1.55],
    [13, -1, 1],
    [11, -16, 1.6],
    [14, -21, 1.3],
    [29, -15, 1.1]
];

const fans = [
    [25, 2, 1.5],
    [27, 1, .85],
    [29, -6, 1.55],
    [30, -9, 2],
    [29, -11, 1.1],
    [22, -11, .75],
    [27, -18, 1.6],
    [15, -20, .8]
];

export const reefArt = { pearl, tower, coral, scallop, kelp };

export function createDeepBlue(world: FjordWorld, ride: WorldObject): FjordWorld {
    return {
        ...world,
        terrain: createBasin(),
        objects: [
            { ...ride, x: 20, z: 7 },
            { ...createObject(world, 'pearl', { x: 20, z: 0 }), name: 'Pearl', sketch: pearl, scale: 2, solid: false },
            {
                ...createObject(world, 'bell', { x: 20, z: -19 }),
                name: 'Bell via kelp left or coral right',
                sketch: tower,
                scale: 2,
                light: '#ffcc69',
                solid: false
            },
            ...createReef(world)
        ],
        game: mission
    };
}

function createReef(world: FjordWorld): WorldObject[] {
    const objects: WorldObject[] = [
        { ...createObject(world, 'crag', { x: 21, z: -9 }), name: 'Split reef', sketch: crag, scale: 2 },
        { ...createObject(world, 'arch', { x: 14.6, z: -9 }), name: 'Kelp arch', sketch: canopy, scale: 2, height: 6.4 }
    ];
    for (const [index, [x, z, scale]] of ribbons.entries()) {
        objects.push({
            ...createObject(world, 'kelp-' + index, { x, z }),
            name: 'Ribbon kelp',
            sketch: kelp,
            scale
        });
    }
    for (const [index, [x, z, scale]] of fans.entries()) {
        objects.push({
            ...createObject(world, 'coral-' + index, { x, z }),
            name: 'Ember coral',
            sketch: coral,
            scale
        });
    }
    for (const [index, { x, z, sketch, scale }] of pearlGarden.entries()) {
        objects.push({
            ...createObject(world, 'garden-' + index, { x, z }),
            name: 'Pearl garden ' + (index + 1),
            solid: false,
            sketch,
            scale
        });
    }
    return objects;
}

function createCarving(rows: readonly string[]) {
    return extrude(
        rows.flatMap((row) => {
            const line = Array.from(row, (ink) => ink + ink).join('');
            return [line, line];
        }),
        4
    );
}

function createBasin(): Terrain {
    const edits: Record<string, TerrainMaterial> = {};
    for (let x = 3; x < 37; x++) {
        for (let z = -30; z < 19; z++) {
            const edge = Math.min(x - 3, 36 - x, z + 30, 18 - z);
            const depth = Math.min(11, 2 + edge * 2 + Math.round(Math.sin(x + z)));
            const fork = Math.max(0, 5 - Math.abs(z + 9) * .52);
            const path = Math.abs(Math.abs(x + .5 - 20) - fork) < 2;
            const ripple = Math.sin(z * 1.6 + 1.7 * Math.cos(x * .8));
            const sand = depth === 11 && (path ? ripple > -.8 : ripple > .66);
            const shells = path && Math.abs(x + .5 - 20) > 1 && ripple > .95;
            edits[[x, -depth - 1, z].join(',')] = shells ? 'Snow' : sand ? 'Sand' : 'Rock';
            for (let y = -depth; y < 0; y++) {
                edits[[x, y, z].join(',')] = 'Water';
            }
        }
    }
    return { ...createTerrain('Blank world', 256, 1), fog: 0, edits };
}
