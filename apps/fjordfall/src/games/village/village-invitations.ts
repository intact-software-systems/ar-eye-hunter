import { createVillageDrawing, extrude } from '../../library/village/village-drawing.ts';
import { mechanismClip } from '../../parts/mechanism-clip.ts';
import type { PlayObject } from '../../play/play-object.ts';
import {
    createObject,
    replaceObject,
    type FjordWorld,
    type GroundPoint,
    type WorldObject
} from '../../world/fjord-world.ts';

export function addTrail(world: FjordWorld) {
    const cliff: WorldObject = {
        ...createObject(world, 'glint-crag', { x: 7, z: -6 }),
        name: 'Sea cliff',
        scale: 2,
        sketch: extrude([
            '   9999999   ',
            '   7777DD7   ',
            '   77DDDD7   ',
            '   7DDDD77   ',
            '  77DDD7777  ',
            '  7DDD77777  ',
            '  7DD7777D7  ',
            '  777777DD7  ',
            ' 777777DDD77 ',
            ' 77777DDDD77 ',
            ' 7777DDDDD77 ',
            ' 777DDDDD777 ',
            '777DDDDDD7777',
            '77DDDDDD77777'
        ], 10)
    };
    const star: WorldObject = {
        ...createObject(world, 'cliff-star', { x: 7, z: -6 }),
        name: 'Cliff glint',
        height: 3,
        solid: false,
        sketch: extrude(['    2    ', '   222   ', '222212222', '   222   ', '    2    '], 3),
        surfaceEffects: { 2: 'Lights' }
    };
    const garden: WorldObject = {
        ...createObject(world, 'tide-garden', { x: 4, z: 0 }),
        name: 'Tide garden',
        height: -1.05,
        solid: false,
        sketch: extrude([' 7  7   7 ', ' 8  7  78 ', ' 88 8  88 ', '  888888  ', ' 66666666 '], 5),
        surfaceEffects: { 7: 'Lights' }
    };
    const missing = [cliff, star, garden].filter((item) => !world.objects.some((existing) => existing.id === item.id));
    return missing.length ? { ...world, objects: [...world.objects, ...missing] } : world;
}

export function findWonder(body: PlayObject, point: GroundPoint, y: number) {
    return !body.broken && !body.heldBy && !body.carrier &&
        Math.hypot(body.box.x - point.x, body.box.z - point.z) < 1.65 && Math.abs(body.elevation - y) < .85;
}

const motor = mechanismClip({ kind: 'Motor', axis: 'z', rpm: 8, backwards: false });

export function wheelAction(world: FjordWorld) {
    const existing = world.objects.find((item) => item.id === 'practice-wheel');
    if (!existing) {
        return 'Set out';
    }
    const wheel = existing.parts?.find((part) => part.id === 'paddles');
    if (!wheel || wheel.locked || wheel.axis !== 'z') {
        return;
    }
    if (!wheel.clip && wheel.ability === 'Manual') {
        return 'Fit motor';
    }
    if (wheel.ability === 'Automatic' && JSON.stringify(wheel.clip) === JSON.stringify(motor)) {
        return 'Reset';
    }
}

export function workshopWheel(world: FjordWorld, action: 'Set out' | 'Fit motor' | 'Reset'): FjordWorld {
    if (action !== wheelAction(world)) {
        return world;
    }
    const existing = world.objects.find((item) => item.id === 'practice-wheel');
    if (action === 'Set out' && !existing) {
        const wheel = createVillageDrawing(world, 'Waterwheel');
        const parts = wheel.parts?.map(({ clip, ...paddles }) => ({ ...paddles, ability: 'Manual' as const }));
        return {
            ...world,
            objects: [...world.objects, {
                ...wheel,
                id: 'practice-wheel',
                name: 'Workshop wheel',
                x: 4,
                z: 8,
                scale: .65,
                parts
            }]
        };
    }
    if (!existing || action === 'Set out') {
        return world;
    }
    const parts = existing.parts?.map((part) => {
        if (part.id !== 'paddles') {
            return part;
        }
        const { clip, ...paddles } = part;
        return action === 'Reset'
            ? { ...paddles, ability: 'Manual' as const }
            : { ...paddles, ability: 'Automatic' as const, clip: motor };
    });
    return replaceObject(world, { ...existing, parts });
}
