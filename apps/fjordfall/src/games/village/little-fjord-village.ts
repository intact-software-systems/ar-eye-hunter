import { createVillageDrawing, extrude } from '../../library/village/village-drawing.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';
import { storyHarbour } from '../story/story-harbour.ts';
import { villageLandmarks } from './village-adventures.ts';

export function isLittleFjordVillage(world: FjordWorld) {
    return world.terrain?.seed === 174 && world.terrain.landscape === 'Fjordfall' &&
        world.objects.some((item) => item.id === 'market' || item.id === 'doorstep');
}

export function littleFjordVillage(id: string): FjordWorld {
    const harbour = storyHarbour(id);
    const kept = harbour.objects.filter((item) =>
        ['mail-boat', 'mail-crate', 'mail-dock', 'port-light'].includes(item.id)
    );
    const shop = {
        ...createObject(harbour, 'market', { x: 0, z: -5 }),
        name: 'Market',
        sketch: extrude([
            ' 22222222222222 ',
            '2211221122112211',
            '2211221122112211',
            ' 5            5 ',
            ' 5            5 ',
            ' 5  77  44 77 5 ',
            '5555555555555555',
            '5775577557755775',
            '5555555555555555'
        ], 7)
    };
    const workshop = {
        ...createObject(harbour, 'workshop', { x: 5, z: 6 }),
        name: 'Workshop',
        sketch: extrude([
            '       22       ',
            '     222222     ',
            '   2222222222   ',
            ' 22222222222222 ',
            '2222222222222222',
            ' 55555555555555 ',
            ' 57775511115775 ',
            ' 57775511115775 ',
            ' 55555511515555 ',
            ' 55555511115555 '
        ], 12),
        scale: 1.5
    };
    const doorstep = { ...createVillageDrawing(harbour, 'Path'), x: 0, z: 5, id: 'doorstep', name: 'Basket path' };
    return {
        ...harbour,
        name: 'Little Fjord Village',
        objects: [...kept, shop, workshop, doorstep, ...villageLandmarks(harbour)]
    };
}

export function villagePlank(world: FjordWorld): WorldObject {
    return {
        ...createObject(world, 'plank', { x: 0, z: 1 }),
        name: 'Pine plank',
        sketch: extrude(['5575557555755575'], 10),
        scale: 2
    };
}
