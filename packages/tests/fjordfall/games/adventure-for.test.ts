import { expect, it } from 'vitest';

import { starter, starterPatterns } from '../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { adventureFor, createAdventure } from '../../../../apps/fjordfall/src/games/create-adventure.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('course');
const source = { ...createObject(world, 'plane', { x: 0, z: 0 }), sketch: starter(starterPatterns.Plane) };

it.each(['Rescue', 'The Lost Lighthouse'] as const)('recognises %s after renaming the project', (adventure) => {
    const project = createAdventure({ world, source, adventure, power: 'Fly' }).right!;
    expect(adventureFor({ ...project, name: 'My project' })).toBe(adventure);
});

it('keeps walking Rescue and unrelated quests with a ride on ordinary game controls', () => {
    expect(adventureFor(instantiate(world, 'Rescue'))).toBeUndefined();
    const reef = instantiate(world, 'Underwater adventure');
    expect(adventureFor({ ...reef, objects: [...reef.objects, { ...source, id: 'ride' }] })).toBeUndefined();
});

it('restores adventure controls when the editor switches a series back to one round', () => {
    const project = createAdventure({ world, source, adventure: 'Rescue', power: 'Drive' }).right!;
    const series = { ...project, game: { ...project.game!, rounds: 2 } };
    expect(adventureFor(series)).toBeUndefined();
    expect(adventureFor({ ...series, game: { ...series.game, rounds: 1 } })).toBe('Rescue');
});
