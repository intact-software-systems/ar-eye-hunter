import { setAbility } from '../abilities/ability.ts';
import { starter } from '../drawing/guide/starters.ts';
import { starterVariation } from '../layers/editable-starters.ts';
import { createTerrain } from '../terrain/landscapes.ts';
import { createObject, type FjordWorld } from '../world/fjord-world.ts';

export function playground(world: FjordWorld): FjordWorld {
    const car = {
        ...createObject(world, 'car', { x: 1.7, z: -4 }),
        name: 'Island car',
        sketch: { ...starterVariation('Car', 0), depth: 16 },
        forward: 3,
        scale: .5
    };
    const plane = {
        ...createObject(world, 'plane', { x: -1.65, z: -4 }),
        name: 'Sunbird',
        sketch: { ...starterVariation('Plane', 0), depth: 12 },
        scale: .55
    };
    const pad = {
        ...createObject(world, 'pad', { x: 0, z: 3 }),
        name: 'Springboard',
        solid: false,
        sketch: { ...starter(['NBBWWBBN', 'NNNNNNNN']), depth: 14 }
    };
    const cottage = {
        ...createObject(world, 'cottage', { x: 0, z: -7 }),
        name: 'Hill house',
        sketch: { ...starterVariation('House', 0), depth: 16 }
    };
    const trees = [-7, -5, 5, 8].map((x, index) => ({
        ...createObject(world, 'tree-' + index, { x, z: index % 2 ? -7 : -1 }),
        name: 'Pine ' + (index + 1),
        sketch: starterVariation('Tree', 18 + index),
        scale: index % 2 ? .6 : 1
    }));
    return {
        ...world,
        terrain: createTerrain('Archipelago', 256, 715),
        objects: [
            setAbility(pad, 'Bounce', true),
            setAbility(car, 'Drive', true),
            setAbility(plane, 'Fly', true),
            cottage,
            ...trees
        ]
    };
}
