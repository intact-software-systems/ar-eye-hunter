import { createLandmarkDrawing } from '../../library/gallery/create-landmark-drawing.ts';
import { createVillageDrawing, extrude } from '../../library/village/village-drawing.ts';
import {
    createTerrain,
    type Terrain,
    type TerrainMaterial
} from '../../terrain/landscapes.ts';
import { protectedCell } from '../../terrain/voxel-world.ts';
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
    spawn: { x: 0, z: 10 },
    instructions:
        'Drive through the gear and coil. Take the pine or mill road to forge a motor and restart the workshop.',
    objectives: [
        { kind: 'Collect', object: 'gear', item: 'Gear', points: 10, dialogue: 'Drive through my golden teeth!' },
        {
            kind: 'Collect',
            object: 'coil',
            item: 'Coil',
            points: 10,
            dialogue: 'Pick me up just ahead to make a motor.'
        },
        {
            kind: 'Craft',
            object: 'forge',
            ingredients: ['Gear', 'Coil'],
            item: 'Motor',
            points: 10,
            dialogue: 'Pines left or mill wheels right. Drive between the fires to forge a motor!'
        },
        {
            kind: 'Deliver',
            object: 'workshop',
            item: 'Motor',
            points: 10,
            dialogue: 'Bring the motor to my big doors to turn the power back on!'
        }
    ]
} as const;

const gear = extrude([
    '    222    ',
    ' 22 212 22 ',
    ' 212222212 ',
    '  22EEE22  ',
    '222E   E222',
    '212E   E212',
    '222E   E222',
    '  22EEE22  ',
    ' 232222232 ',
    ' 33 232 33 ',
    '    333    '
], 4);

const coil = extrude([
    'DCCCCCCCD',
    'DEEEEEEED',
    ' 3322233 ',
    '332112233',
    '433333334',
    '332112233',
    '433333334',
    '332112233',
    ' 4333334 ',
    'DEEEEEEED',
    'DCCCCCCCD'
], 5);

const furnace = [
    '   ECCCCE   ',
    '    DCCD    ',
    '    CDDC    ',
    '    DCCD    ',
    '   EDCCDE   ',
    '  EDCCCCDE  ',
    ' EDCCDDCCDE ',
    'EDCDEEEEDCDE',
    'EDCE  3 ECDE',
    'ECE  23  ECE',
    'EDE 3223 EDE',
    'ECE322123ECE',
    'EDE221112EDE',
    'ECCCCCCCCCCE',
    'DDDEEDDEEDDD',
    'EEE      EEE'
];
const forge = createPassage(furnace, 8);

const workshop = extrude([
    '   ECCCCCE                           ',
    '   EDDDDDE                           ',
    '    44444               ECCCCE       ',
    '    41114               EDDDDE       ',
    '    44444                4444        ',
    '    44444                4114        ',
    '    41114        22      4444        ',
    '    44444       2112     4444        ',
    '    44444      21EE12    4114        ',
    '    41114     21E44E12   4444        ',
    '    44444    21E4224E12  4444        ',
    '    44444   21E42EE24E12 4444        ',
    '    41114  21E42E77E24E124114        ',
    '    44444 21E42E7GG7E24E12444        ',
    ' GGGGGGGG21E442E7GG7E244E12GGGGGGGGG ',
    'CCCCCCCC21E44442E77E24444E12CCCCCCCCC',
    'DDDDDDD21EEEEEEE2222EEEEEEE12DDDDDDDD',
    ' EBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBE ',
    ' E4GG4GG4GG4EEEEEEEEEEEEE4GG4GG4GG4E ',
    ' E4774774774EBBBBEEBBBBBE4774774774E ',
    ' E4444444444EB2BBEEBBB2BE4444444444E ',
    ' E4774774774EBB2BEEBB2BBE4774774774E ',
    ' E4664664664EBBB2EEB2BBBE4664664664E ',
    ' E4444444444EBBBB22BBBBBE4444444444E ',
    ' ECCCCCCCCCCEBBB2EEB2BBBECCCCCCCCCCE ',
    ' EDDDDDDDDDDEBB2BEEBB2BBEDDDDDDDDDDE ',
    ' ECCCCCCCCCCEB2BBEEBBB2BECCCCCCCCCCE ',
    ' EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE '
], 12);

export function createForgottenValley(world: FjordWorld, ride: WorldObject): FjordWorld {
    return {
        ...world,
        game: mission,
        terrain: createMillRoads(),
        objects: [
            ride,
            { ...createObject(world, 'gear', { x: 0, z: 2 }), name: 'Gear', sketch: gear, scale: 1.5, solid: false },
            { ...createObject(world, 'coil', { x: 0, z: -4 }), name: 'Coil', sketch: coil, scale: 1.7, solid: false },
            {
                ...createObject(world, 'forge', { x: 0, z: -22 }),
                name: 'Forge via pines left or mills right',
                sketch: forge,
                scale: 1.4,
                solid: false
            },
            {
                ...createObject(world, 'workshop', { x: 0, z: -30 }),
                name: 'Workshop',
                sketch: workshop,
                light: '#ffdd70',
                scale: 2,
                solid: false
            },
            ...createMillYard(world)
        ]
    };
}

function createMillYard(world: FjordWorld): WorldObject[] {
    const pine = createLandmarkDrawing(world, 'FrostPine');
    const mill = createVillageDrawing(world, 'Waterwheel');
    const trees = [
        { x: -5, z: 2, scale: .8 },
        { x: -6, z: -4, scale: 1.2 },
        { x: -9, z: -10, scale: .85 },
        { x: -10, z: -15, scale: 1.4 },
        { x: -8, z: -17, scale: .8 },
        { x: -6, z: -23, scale: .95 },
        { x: -7, z: -31, scale: 1.5 },
        { x: 7, z: -31, scale: 1.3 }
    ];
    return [
        { ...createLandmarkDrawing(world, 'Cairn'), x: 0, z: -13, scale: .85 },
        ...trees.map((point, index) => ({ ...pine, ...point, id: 'pine-' + index })),
        { ...mill, id: 'mill-bank', x: 6, z: -1, scale: .9 },
        { ...mill, id: 'mill-bend', x: 9, z: -11, scale: 1.25 },
        { ...mill, id: 'mill-ford', x: 8, z: -18, scale: .9 }
    ];
}

function createMillRoads(): Terrain {
    const edits: Record<string, TerrainMaterial> = {};
    for (let z = -41; z < 14; z++) {
        const fork = Math.max(0, 5 - Math.abs(z + 13) * .55);
        for (let x = -18; x < 18; x++) {
            if (protectedCell(x, z)) {
                continue;
            }
            const distance = Math.abs(x + .5);
            const road = Math.abs(distance - fork);
            const river = x >= 7 && x <= 10 + Math.round(Math.cos(z * .6));
            const verge = road < 2.5 ? 'Wood' : 'Snow';
            edits[[x, -1, z].join(',')] = river ? 'Water' : road < 1.6 ? 'Road' : verge;
            const ridge = Math.floor((distance - 11) * (.85 + .45 * Math.sin(z * .38 + x * .16)));
            for (let y = 0; y < ridge; y++) {
                edits[[x, y, z].join(',')] = y === ridge - 1 ? 'Snow' : 'Rock';
            }
        }
    }
    return { ...createTerrain('Blank world', 256, 1), edits, fog: 15 };
}
