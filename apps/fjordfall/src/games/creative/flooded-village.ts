import { starter, starterPatterns } from '../../drawing/guide/starters.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import { createObject, type FjordWorld, type WorldObject } from '../../world/fjord-world.ts';

export function floodedVillage(world: FjordWorld, ride: WorldObject, terrain: Terrain): FjordWorld {
    const raft = starter([
        '    RRR',
        '   RRRRR',
        '   YNYNY   BBB',
        ' Y YYYYY  BBBBB',
        '  Y RRR   YNYNY Y',
        '   RRWRR  YYYYYY',
        '    RRR  YYBWBB',
        '    N N   N N',
        'YYYYYYYYYYYYYYYYYY',
        ' NRRNNRRNNRRNNRRN'
    ]);
    const shelter = starter([
        '         NRRRRR',
        '         NWWWWW',
        '         N',
        '        BBB',
        '      BBBWBBB',
        '    BBBWWWWWBBB',
        '  BBBWWWWWWWWWBBB',
        'BBBBBBBBBBBBBBBBBBB',
        '  WYYWWNNNNNWWYYW',
        '  WYYWWNYYYNWWYYW',
        '  WWWWWNYYYNWWWWW',
        ' NNNNNNNNNNNNNNNNN'
    ]);
    const houses = [
        { x: -5, z: 1, rows: 9 },
        { x: 6, z: -2, rows: 7 },
        { x: -6, z: -6, rows: 6 },
        { x: 5, z: -10, rows: 9 }
    ].map(({ x, z, rows }, index) => ({
        ...createObject(world, 'rooftop-' + index, { x, z }),
        name: 'Flooded house ' + (index + 1),
        sketch: starter(starterPatterns.House.slice(0, rows))
    }));
    return {
        ...world,
        terrain: { ...terrain, night: false },
        objects: [
            ride,
            {
                ...createObject(world, 'family-raft', { x: 0, z: 1 }),
                name: 'Family raft',
                sketch: raft,
                scale: .6,
                solid: false
            },
            {
                ...createObject(world, 'safe-haven', { x: 0, z: -20 }),
                name: 'Safe haven',
                sketch: shelter,
                solid: false
            },
            ...houses
        ],
        game: {
            quest: true,
            teams: false,
            goal: 0,
            seconds: 0,
            spawn: { x: 0, z: 10 },
            instructions: 'Rescue the family on the raft and take them to the blue-roofed shelter.',
            objectives: [
                {
                    kind: 'Collect',
                    object: 'family-raft',
                    item: 'Family',
                    points: 10,
                    dialogue: 'Sail ahead or fly low to pick us up!'
                },
                {
                    kind: 'Deliver',
                    object: 'safe-haven',
                    item: 'Family',
                    points: 10,
                    dialogue: 'Follow the channel to the blue roof. Come down low to bring everyone home!'
                }
            ]
        }
    };
}
