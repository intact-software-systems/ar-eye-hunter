import type { Sketch } from '../../drawing/extrusion.ts';
import { extrude } from '../../library/village/village-drawing.ts';
import { wholeCreation } from '../../parts/animation/animation-track.ts';
import { createClip } from '../../parts/animation/animation.ts';
import { SELF } from '../../rules/object-rule.ts';
import { pine } from '../../terrain/archipelago-shore.ts';
import { createTerrain, type TerrainMaterial } from '../../terrain/landscapes.ts';
import {
    createObject,
    createWorld,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';

function glen() {
    const edits: Record<string, TerrainMaterial> = {};
    for (let z = -8; z <= 8; z++) {
        for (let x = -4; x < 4; x++) {
            edits[[x, -1, z].join(',')] = 'Snow';
        }
    }
    for (const x of [-6, 5]) {
        for (const z of [-5, 2, 8]) {
            pine(edits, { x, z, base: 0 });
        }
    }
    for (let x = -5; x < 5; x++) {
        const height = Math.max(0, 6 - Math.round(Math.abs(x + .5) * 1.55));
        for (let y = 0; y <= height; y++) {
            edits[[x, y, -8].join(',')] = y === height ? 'Snow' : 'Rock';
        }
    }
    return { ...createTerrain('Snowlands', 256, 231), edits, night: true };
}

function trail(world: FjordWorld): WorldObject[] {
    // Flat, split soles alternate left and right. These belong to the traveller
    // and outlast the player's own fading prints, even on Low.
    const boot = extrude(['     '], 8, [[' DDD '], ['DDDDD'], ['DDDDD'], ['DDDDD'], [' DDD '], ['     '], [' DDD '], [
        ' DDD '
    ]]);
    return Array.from({ length: 12 }, (_, i) => ({
        ...createObject(world, 'track' + i, { x: i % 2 ? .28 : -.28, z: i < 6 ? 8.2 - i * .6 : 2.8 - (i - 6) * .6 }),
        name: 'Snow track',
        sketch: boot,
        scale: .65,
        solid: false
    }));
}

function celebrate() {
    return [
        { kind: 'Light up', target: 'traveller' },
        { kind: 'Start animation', target: 'traveller', name: 'jump' },
        { kind: 'Play sound', target: SELF, sound: 'Bell' }
    ] as const;
}

export function wildernessTrail(id: string, sketch: Sketch | undefined, shelter: boolean): FjordWorld {
    const world = createWorld(id);
    const ice = frozenWaterfall(world);
    const traveller = snowTraveller(world, shelter);
    const example = shelter
        ? extrude([
            '    G    ',
            '   G4G   ',
            '  G444G  ',
            ' G44444G ',
            'G4444444G',
            ' BBB2BBB ',
            ' B2BBB2B ',
            ' BBB BBB ',
            ' BBB BBB '
        ], 6)
        : extrude([' 333333333 ', '  B     B  ', 'G B     B G', ' GGGGGGGGG '], 6);
    const drawing = {
        ...createObject(world, 'invention', { x: shelter ? .75 : 0, z: shelter ? -2 : 4 }),
        sketch: sketch ?? example,
        scale: sketch ? .5 : 1.85
    };
    const help: WorldObject = shelter
        ? {
            ...drawing,
            name: 'Warm shelter',
            light: '#ffad3c',
            rules: [{ id: 'warm', trigger: 'Interact', actions: [{ kind: 'Light up', target: SELF }, ...celebrate()] }]
        }
        : {
            ...drawing,
            name: 'Rescue sled',
            solid: false,
            rules: [{
                id: 'tow',
                trigger: 'Proximity',
                radius: 1,
                actions: [
                    { kind: 'Give item', target: SELF, name: 'Sled' },
                    { kind: 'Pick up', target: SELF },
                    { kind: 'Play sound', target: SELF, sound: 'Chime' }
                ]
            }]
        };
    return {
        ...world,
        name: 'The Northern Wilderness',
        terrain: glen(),
        objects: [ice, ...trail(world), traveller, help]
    };
}

function frozenWaterfall(world: FjordWorld): WorldObject {
    const fall = extrude(
        [
            ' GGGGGGGGGGGGGGGGGG ',
            ' 7G7G7G776G7G6777G7 ',
            '  7G77G676GG76G777  ',
            '  7G67G6767G76G6G7  ',
            '   G6776767G7GG6G   ',
            '    67G6767G7GG67   ',
            '    67G6767G76G67   ',
            '    67G6G67G76G67   ',
            '    67G6767G76G67   ',
            '    67G6767G76G67   ',
            '   77GG777GG77G777  ',
            ' 7GGG77777G77GGG77G '
        ].flatMap((row) => [row, row]),
        5
    );
    return {
        ...createObject(world, 'falls', { x: 0, z: -6 }),
        name: 'Frozen waterfall',
        scale: 2,
        sketch: fall
    };
}

function snowTraveller(world: FjordWorld, shelter: boolean): WorldObject {
    const friend = {
        ...createObject(world, 'traveller', { x: -1.65, z: -2 }),
        name: 'Snow traveller',
        scale: 1.4,
        solid: false,
        light: '#ffad3c',
        sketch: extrude([
            '  2  ',
            ' 444 ',
            '44444',
            ' 1D1 ',
            ' 111 ',
            ' 222 ',
            '33333',
            '13131',
            ' DDD ',
            ' D D ',
            ' E E '
        ], 3)
    };
    return {
        ...friend,
        parts: [{ ...wholeCreation(friend), id: 'jump', clip: { ...createClip('Bounce', 'y', 3), loop: false } }],
        rules: shelter
            ? []
            : [{
                id: 'rescue',
                trigger: 'Proximity',
                radius: 2,
                condition: { kind: 'Has item', name: 'Sled' },
                actions: celebrate()
            }]
    };
}
