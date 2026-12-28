import { defaults } from '../../abilities/ability.ts';
import { GRID_SIZE, type Sketch } from '../../drawing/extrusion.ts';
import { starter } from '../../drawing/guide/starters.ts';
import { wholeCreation } from '../../parts/animation/animation-track.ts';
import { createClip } from '../../parts/animation/animation.ts';
import { animate } from '../../play/actions/part-animation.ts';
import { computeDistance } from '../../play/physics/collision.ts';
import type { PlayObject } from '../../play/play-object.ts';
import { SELF, type RuleTrigger } from '../../rules/object-rule.ts';
import type { sounds } from '../../rules/rule-actions.ts';
import { scoreOf, song } from '../../rules/tunes.ts';
import { createTerrain } from '../../terrain/landscapes.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';
import type { GameStatus } from '../game-definition.ts';
import { holdReveal, reveal } from './reveal.ts';

const sentinel = 'sleeping-giant';

function openingEyes(closed: Sketch) {
    // Each sleeping eye spans three starter squares by two, at three pixels per square.
    const eye = [
        '  #####  ',
        ' **##### ',
        ' **##### ',
        ' ####### ',
        ' ####### ',
        '  #####  '
    ];
    const grid = [...closed.grid];
    const lids = new Set<number>();
    for (const left of [19, 37]) {
        eye.forEach((row, y) => {
            for (let x = 0; x < row.length; x++) {
                const pixel = (28 + y) * GRID_SIZE + left + x;
                grid[pixel] = row[x] === '*' ? 16 : row[x] === '#' ? 15 : 1;
                lids.add(pixel);
            }
        });
    }
    return reveal(
        { ...closed, grid },
        { id: 'eyelids', name: 'Open eyes' },
        (_, pixel) => lids.has(pixel) ? closed.grid[pixel] : undefined
    );
}

const sleepingFace = [
    '        YYYY',
    '       YYWWYY',
    '      BBBBBYY',
    '     BBBBBBBBYYY',
    '    BBNBBNBBBNYY',
    '   WWWWWWWWWWW YY',
    '   NNNNNNNNNNN',
    '  YYWWWWWWWWWYY',
    '  YWNWWWRWWWNWY',
    '  YWWNNWRWNNWWY',
    '  NYWWWRRRWWWYN',
    '   NYYYYYYYYYN',
    '  BBNYYNNNYYNBB',
    ' BBWWNYYYYYNWWBB',
    ' BBBBBNYYYNBBBBB',
    ' WWWBBBNYNBBBWWW',
    ' YYYBBBBYBBBBYYY',
    '    NNNN NNNN',
    '   NNNNN NNNNN'
];

export function sleepingFaceDrawing(world: FjordWorld): WorldObject {
    const eyes = openingEyes(starter(sleepingFace));
    const body: WorldObject = {
        ...createObject(world, sentinel, { x: 0, z: -6 }),
        name: 'Sleeping Giant',
        scale: .95,
        light: '#492508',
        sketch: eyes.sketch,
        rules: [{
            id: 'nudge',
            trigger: 'Creation arrives',
            actions: [{ kind: 'Play sound', target: SELF, sound: 'Chime' }]
        }]
    };
    const clip = { ...createClip('Bob', 'y', 4), loop: false, repeat: 2 };
    return { ...body, parts: [{ ...wholeCreation(body), id: 'celebrate', clip }, eyes.part] };
}

export function sleepingGiant(
    world: FjordWorld,
    ride: WorldObject,
    sound: typeof sounds[number] = song(['C', 'E', 'G'])
): FjordWorld {
    return {
        ...world,
        terrain: createTerrain('Fjordfall', 256, 174),
        objects: [
            {
                ...ride,
                abilities: { ...(ride.abilities ?? defaults), horn: false },
                rules: [{
                    id: 'dawn',
                    trigger: 'Honk input',
                    actions: [{ kind: 'Play sound', target: SELF, sound }]
                }]
            },
            sleepingFaceDrawing(world),
            {
                ...createObject(world, 'dawn-bell', { x: -3, z: -3 }),
                name: 'Gold bell',
                sketch: starter(['  YYY', '  Y Y', ' YYYYY', ' YWYYY', ' YWYYY', 'YYYYYYY', '   R']),
                abilities: { ...defaults, enabled: ['Play sound'], sound: 'Bell' }
            }
        ]
    };
}

export class GiantAwakening {
    private readonly giant?: PlayObject;
    private readonly ride?: PlayObject;
    private heard = false;
    private wokeAt = 0;
    private started = false;

    constructor(objects: ReadonlyMap<string, PlayObject>) {
        this.giant = objects.get(sentinel);
        this.ride = objects.get('ride');
    }

    private inRange(source: PlayObject | undefined) {
        const body = this.giant;
        if (!body || body.broken || !source || source.broken) {
            return false;
        }
        const height = Math.max(0, source.bottom - body.deck, body.bottom - source.deck);
        return Math.hypot(computeDistance(source.box, body.box), height) <= 5;
    }

    hear(source: PlayObject, sound: string, trigger: RuleTrigger['trigger'] | undefined) {
        // The first sensor sample includes drawings already touching the giant.
        if (!this.started && trigger === 'Creation arrives') {
            return;
        }
        if ((sound === 'Bell' || sound === 'Chime' || scoreOf(sound)) && this.inRange(source)) {
            this.heard = true;
        }
    }

    advance(tick: number) {
        this.started = true;
        const body = this.giant;
        if (!body || body.broken) {
            return;
        }
        const eyes = body.animations.get('eyelids');
        if (!this.wokeAt && (this.heard || body.flashTick === tick || eyes === tick)) {
            this.wokeAt = tick;
            body.lit = true;
            if (body.item.parts?.some((part) => part.id === 'celebrate' && part.clip)) {
                animate(body, 'celebrate', { play: true, tick });
            }
        }
        if (this.wokeAt) {
            holdReveal(body, 'eyelids', this.wokeAt);
        }
    }

    get awake() {
        return this.wokeAt > 0;
    }

    status(): GameStatus {
        return {
            hornLabel: 'Sing',
            result: this.wokeAt ? 'solo won' : '',
            progress: this.wokeAt
                ? 'The giant is awake!'
                : this.inRange(this.ride)
                ? 'Sing now!'
                : 'Wake the sleeping giant',
            instruction:
                'Drive close and tap Sing, ring the gold bell, wire Flash lights to the giant or give it a nudge.',
            seconds: 0,
            place: 0,
            inventory: [],
            scores: []
        };
    }
}
