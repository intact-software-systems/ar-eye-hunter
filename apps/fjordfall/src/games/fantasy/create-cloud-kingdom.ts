import { extrude } from '../../library/village/village-drawing.ts';
import { createTerrain } from '../../terrain/landscapes.ts';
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
    spawn: { x: 20, z: 10 },
    instructions: 'Fly your airship through the star. Take it through the arch or over the top to light the Sky Crown.',
    objectives: [
        {
            kind: 'Collect',
            object: 'star',
            item: 'Star',
            points: 10,
            dialogue: 'Fly straight ahead to catch the star!'
        },
        {
            kind: 'Deliver',
            object: 'crown',
            item: 'Star',
            points: 10,
            dialogue: 'Fly through the arch or rise above it. Come back down to light the Sky Crown!'
        }
    ]
} as const;

const star = extrude([
    '3',
    '323',
    '323',
    '32123',
    '32123',
    '33222122233',
    '322211G112223',
    '32221G112223',
    '3222112223',
    '322212223',
    '322222223',
    '322333223',
    '323   323',
    '3       3'
], 4);

const crown = extrude([
    '2',
    '212',
    '2     212     2',
    '21   21112   12',
    '212  21112  212',
    ' 21221171122121 ',
    ' 3211176711123 ',
    ' 3222117112223 ',
    ' 3322211122233 ',
    ' 6222222222226 ',
    ' 6676677766766 ',
    ' 6556556556556 '
], 8);

const turret = extrude(
    [
        '     222222',
        '     2333  ',
        '     2     ',
        '5',
        '656',
        '656',
        '66556',
        '66556',
        '7666555',
        '7666555',
        '766665555',
        '766665555',
        '22222222222',
        '11GGGGGCC',
        '1GGGEGGC',
        '1GGGEGGC',
        '1GGG2GGC',
        '66677766',
        '1GGGGGGC',
        '1GGGGGGC',
        '1GGGEGGC',
        '1GGGEGGC',
        '1GGG2GGC',
        '1GGGGGGC',
        '66677766',
        '1GGGGGGC',
        '1GGGGGGC',
        '11GGGGCC'
    ].flatMap((row) => {
        const wide = Array.from(row, (ink) => ink + ink).join('');
        return [wide, wide];
    }),
    12
);

const arch = extrude([
    '2',
    '212',
    '21112',
    '2222222222222222222211122222222222222222222',
    '1GGGGGGGGGGGGGGGGGGG222GGGGGGGGGGGGGGGGGGG1',
    '1GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG1',
    '1GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG1',
    '6777777777777777777777777777777777777777776',
    '6666666666666666666666666666666666666666666',
    '6666666666                       6666666666',
    '66666                                 66666',
    '66                                       66'
], 8);

const cloud = extrude([
    'GGGGGGGGGG',
    'GGGGGGGGGGGGGGG',
    '      GGGGG   GGGGGGGGGGGGGGGGGG  GGGG     ',
    '    GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG  ',
    '   GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG ',
    'GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG',
    'GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG',
    '77GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG77',
    '7777GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG7777',
    '77777777777777777777777777777777777',
    '6666677777777777777777766666',
    '666666666666666666',
    '566666665',
    '55555'
], 16);

const islands = [
    { x: 13.5, z: -10, height: 27, scale: 2 },
    { x: 26.5, z: -10, height: 27, scale: 2 },
    { x: 15, z: -28, height: 29, scale: 1.55 },
    { x: 25, z: -28, height: 29, scale: 1.55 },
    { x: 20, z: -32, height: 31, scale: 2 },
    { x: 2, z: -22, height: 33, scale: 1 },
    { x: 39, z: -15, height: 24, scale: 1.4 }
];

export function createCloudKingdom(world: FjordWorld, ride: WorldObject): FjordWorld {
    return {
        ...world,
        terrain: { ...createTerrain('Blank world', 256, 1), fog: 18 },
        objects: [
            { ...ride, x: 20, z: 7, height: 30 },
            {
                ...createObject(world, 'star', { x: 20, z: 0 }),
                name: 'Star',
                sketch: star,
                scale: 2,
                solid: false,
                height: 30
            },
            {
                ...createObject(world, 'crown', { x: 20, z: -24 }),
                name: 'Sky Crown',
                sketch: crown,
                scale: 2,
                height: 30,
                light: '#ffcb55',
                solid: false
            },
            {
                ...createObject(world, 'arch', { x: 20, z: -10 }),
                name: 'Cloud arch',
                sketch: arch,
                scale: 2,
                height: 35
            },
            ...createSkyline(world)
        ],
        game: mission
    };
}

function createSkyline(world: FjordWorld) {
    const objects: WorldObject[] = [];
    for (const [index, { x, z, height, scale }] of islands.entries()) {
        objects.push({
            ...createObject(world, 'turret-' + index, { x, z }),
            name: 'Wind tower',
            sketch: turret,
            scale,
            height
        });
    }
    const banks = [
        ...islands,
        { x: 20, z: -24, height: 30, scale: 2 },
        { x: 14, z: 0, height: 29, scale: 1.5 },
        { x: 26, z: 2, height: 28, scale: 1.8 },
        { x: 20, z: 7, height: 29, scale: 2 },
        { x: 21, z: -16, height: 24, scale: 2 },
        { x: 7, z: -3, height: 32, scale: 1.2 },
        { x: 31, z: -4, height: 34, scale: 1.3 }
    ];
    for (const [index, { x, z, height, scale }] of banks.entries()) {
        objects.push({
            ...createObject(world, 'cloud-' + index, { x, z }),
            name: 'Cloud bank',
            sketch: cloud,
            scale,
            height: height - 1.4 * scale,
            solid: false
        });
    }
    return objects;
}
