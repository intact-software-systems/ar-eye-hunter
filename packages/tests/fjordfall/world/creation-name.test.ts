import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createObject, createWorld, deleteObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { adjustLaunch, prepareLaunch } from '../../../../apps/fjordfall/src/world/release/launch.ts';

const origin = { ...createWorld('workshop'), sketch: createTrout() };
const source = createObject(origin, 'draft', { x: 0, z: 7.6 });
const destination = {
    ...createWorld('island'),
    objects: [
        { ...source, id: 'bird', x: -8 },
        { ...source, id: 'house', x: 5, name: 'Creation 2' },
        { ...source, id: 'crane', x: 9, name: 'Creation 3' }
    ]
};
const afterDeletion = deleteObject(destination, 'house');

it('skips numbers still in use after a deletion when making a local drawing', () => {
    const next = createObject(afterDeletion, 'new', { x: 0, z: 2 });
    expect(next.name).toBe('Creation 4');
});

it('disambiguates only the arriving default copy, including when moving the preview', () => {
    const trial = prepareLaunch({ source, origin, destination: afterDeletion, kind: 'Vehicle', nextId: () => 'car' });
    if (typeof trial === 'string' || 'issue' in trial) {
        throw Error(typeof trial === 'string' ? trial : trial.issue);
    }
    expect(trial.world.objects.map((item) => item.name)).toEqual(['Creation 1', 'Creation 3', 'Creation 4']);
    expect(adjustLaunch(trial, { ...trial.item, turns: 1 })).toMatchObject({ item: { name: 'Creation 4' } });
    expect(source.name).toBe('Creation 1');
    expect(afterDeletion.objects.map((item) => item.name)).toEqual(['Creation 1', 'Creation 3']);
});

it.each(['Milly', 'Creation 2', 'Creation 1'])('preserves the chosen name %s even when shared', (name) => {
    const trial = prepareLaunch({
        source: { ...source, name },
        origin: name === 'Creation 1' ? undefined : origin,
        destination: { ...destination, objects: [{ ...destination.objects[0], name }] },
        kind: 'Companion',
        nextId: () => 'friend'
    });
    expect(trial).toMatchObject({ item: { name } });
});

it('numbers a second launch of a retained draft after the workshop gained a copy', () => {
    const workshop = { ...origin, objects: [{ ...source, id: 'first', x: -8 }] };
    const trial = prepareLaunch({
        source,
        origin: workshop,
        destination: workshop,
        kind: 'Vehicle',
        nextId: () => 'second'
    });
    expect(trial).toMatchObject({ world: { objects: [{ name: 'Creation 1' }, { name: 'Creation 2' }] } });
    expect(source.name).toBe('Creation 1');
});
