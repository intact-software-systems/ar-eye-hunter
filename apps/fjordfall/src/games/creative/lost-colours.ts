import { starter } from '../../drawing/guide/starters.ts';
import type { PlayObject } from '../../play/play-object.ts';
import { SELF } from '../../rules/object-rule.ts';
import { createTerrain } from '../../terrain/landscapes.ts';
import { createObject, type FjordWorld, type WorldObject } from '../../world/fjord-world.ts';
import type { GameStatus } from '../game-definition.ts';
import { holdReveal, reveal } from './reveal.ts';

export const colourIds = ['colour-red', 'colour-blue', 'colour-yellow'] as const;

const garden = {
    'colour-red': {
        name: 'Red tulip',
        x: -1.65,
        z: 3,
        petals: [
            '      R',
            ' R   RRR   R',
            ' RR RRWRR RR',
            ' RRRRRWRRRRR',
            ' RRWRRRRRRWR',
            ' RRWRRRRRRWR',
            '  RRRRRRRRR',
            '   RRNNNRR',
            '    RRRRR'
        ]
    },
    'colour-blue': {
        name: 'Blue star',
        x: 1.65,
        z: -1,
        petals: [
            '      B',
            '     BBB',
            ' BB  BWB  BB',
            ' BBBBBBBBBBB',
            '  BWBBBBBWB',
            '   BBWWWBB',
            'BBB BBWBB BBB',
            ' BBBBWWWBBBB',
            '   BBBBBBB',
            '  BBBB BBBB',
            '  BB     BB'
        ]
    },
    'colour-yellow': {
        name: 'Golden sun',
        x: -1.65,
        z: -5,
        petals: [
            '     YYY',
            ' YY  YWY  YY',
            ' YYYYYYYYYYY',
            '  YYYNNNYYY',
            'YYYYNWNWNYYYY',
            'YWYYNNNNNYYWY',
            'YYYYNWWWNYYYY',
            '  YYYNNNYYY',
            ' YYYYYYYYYYY',
            ' YY  YWY  YY',
            '     YYY'
        ]
    }
};

function flower(world: FjordWorld, id: typeof colourIds[number]): WorldObject {
    const { name, x, z, petals } = garden[id];
    const art = starter([
        ...petals,
        '      N',
        ' NN   N',
        ' NWNN N   NNN',
        '  NNNNN NNNWN',
        '    NNNNNNNN',
        '      N'
    ]);
    const grid = art.grid.map((ink) => ink === 14 ? 9 : ink);
    const { sketch, part } = reveal(
        { ...art, grid },
        { id: 'snow', name: 'Melt snow' },
        (ink) => [2, 4, 7].includes(ink) ? 16 : undefined
    );
    return {
        ...createObject(world, id, { x, z }),
        sketch,
        name,
        parts: [part],
        solid: false,
        scale: .9,
        light: '#263340',
        rules: [{
            id: 'bloom',
            trigger: 'Creation arrives',
            actions: [{ kind: 'Flash lights', target: SELF }]
        }]
    };
}

export function lostColours(world: FjordWorld, ride: WorldObject): FjordWorld {
    return {
        ...world,
        terrain: { ...createTerrain('Snowlands', 256, 331), weather: 'Snow' },
        objects: [ride, ...colourIds.map((id) => flower(world, id))]
    };
}

export class ColourReturn {
    private readonly flowers: PlayObject[];
    private readonly restored = new Map<PlayObject, number>();

    constructor(objects: ReadonlyMap<string, PlayObject>) {
        this.flowers = colourIds.map((id) => objects.get(id)).filter((item) => !!item);
    }

    advance(tick: number) {
        for (const body of this.flowers) {
            const melt = body.animations.get('snow');
            const start = this.restored.get(body) ?? melt ?? (body.flashTick === tick ? tick : undefined);
            if (body.broken || start === undefined) {
                continue;
            }
            holdReveal(body, 'snow', start);
            this.restored.set(body, start);
        }
    }

    status(): GameStatus {
        const count = this.restored.size;
        const won = count === colourIds.length;
        return {
            result: won ? 'solo won' : '',
            progress: won ? 'All colours restored!' : 'Colours ' + count + '/' + colourIds.length,
            instruction: 'Drive through each snowy flower or signal Flash lights or Melt snow.',
            seconds: 0,
            place: 0,
            inventory: [],
            scores: []
        };
    }
}
