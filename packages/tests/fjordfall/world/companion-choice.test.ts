import { expect, it } from 'vitest';

import {
    CompanionChoice,
    type CompanionBond,
    type CompanionHouse
} from '../../../../apps/fjordfall/src/world/companion-choice.ts';

const fox: CompanionBond = { world: 'forest', object: 'fox', travelling: true };
const resting = { ...fox, travelling: false };
const trained: CompanionBond = {
    ...resting,
    movement: 'Fly',
    tricks: [
        { name: 'Jump', moves: ['Hop'] },
        { name: 'Double', moves: ['Spin', 'Spin'] },
        { name: 'The little fox dance', moves: ['Spin', 'Hop', 'Wiggle', 'Hop', 'Spin'] }
    ]
};

const cabin: CompanionHouse = { roof: 'Round', paint: 'Berry', left: 'Lantern', right: 'Flowers' };
const housed = { ...trained, house: cabin };

function memory(initial?: unknown) {
    const values = new Map<string, unknown>();
    return {
        hydrate: async () => {},
        get: async (key: string) => values.has(key) ? values.get(key) : initial,
        set: async (key: string, value: unknown) => {
            values.set(key, value);
        },
        delete: async (key: string) => values.delete(key),
        close: async () => true
    };
}

it('shows a changed choice immediately and remembers one resting companion after reopening', async () => {
    const store = memory();
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    const seen: (CompanionBond | undefined)[] = [];
    const unsubscribe = choice.subscribe(() => seen.push(choice.snapshot().bond));
    const edit = choice.choose(fox);
    expect(seen.at(-1)).toEqual(fox);
    unsubscribe();
    await edit;
    await choice.choose(resting);
    expect(seen.at(-1)).toEqual(fox);
    await choice.dispose();
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot()).toEqual({ bond: resting, busy: false, temporary: false, forgetFailed: false });
});

it('ignores a stale read and drains edits through forget before closing', async () => {
    const store = memory();
    const delayed = Promise.withResolvers<void>();
    const choice = new CompanionChoice(async () => ({
        ...store,
        get: async () => {
            await delayed.promise;
            return fox;
        }
    }));
    const loading = choice.start();
    const edit = choice.choose(resting);
    delayed.resolve();
    await loading;
    expect(choice.snapshot().bond).toEqual(resting);
    await edit;
    void choice.choose(fox);
    void choice.choose(undefined);
    await choice.dispose();
    await choice.choose(fox);
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond).toBeUndefined();
});

it.each([null, { ...fox, world: 'bad id' }, { ...fox, object: 'self' }, { ...fox, travelling: 'no' }, { ...fox, extra: true }])(
    'does not invite a malformed saved companion %j',
    async (value) => {
        const choice = new CompanionChoice(async () => memory(value));
        await choice.start();
        expect(choice.snapshot().bond).toBeUndefined();
    }
);

it('keeps the new choice for this session and reports an unavailable store', async () => {
    const choice = new CompanionChoice(async () => {
        throw Error('offline');
    });
    await choice.start();
    expect(choice.snapshot().forgetFailed).toBe(false);
    await choice.choose(fox);
    expect(choice.snapshot()).toEqual({ bond: fox, busy: false, temporary: true, forgetFailed: false });
});

it('keeps house and tricks temporary after a failed write until a newer choice is saved', async () => {
    const store = memory();
    let writable = false;
    const choice = new CompanionChoice(async () => ({
        ...store,
        set: async (key, value) => {
            if (!writable) {
                throw Error('quota');
            }
            await store.set(key, value);
        }
    }));
    await choice.start();
    await choice.choose(housed);
    expect(choice.snapshot()).toEqual({ bond: housed, busy: false, temporary: true, forgetFailed: false });
    writable = true;
    const travelling = { ...housed, travelling: true };
    await choice.choose(travelling);
    expect(choice.snapshot()).toEqual({ bond: travelling, busy: false, temporary: false, forgetFailed: false });
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond).toEqual(travelling);
});

it('warns when forgetting only worked locally and clears that warning after retry', async () => {
    const store = memory();
    let writable = false;
    const choice = new CompanionChoice(async () => ({
        ...store,
        delete: async (key) => {
            if (!writable) {
                throw Error('unavailable');
            }
            return store.delete(key);
        }
    }));
    await choice.start();
    await choice.choose(fox);
    await choice.choose(undefined);
    expect(choice.snapshot()).toEqual({ bond: undefined, busy: false, temporary: true, forgetFailed: true });
    const stale = new CompanionChoice(async () => store);
    await stale.start();
    expect(stale.snapshot().bond).toEqual(fox);
    writable = true;
    const retry = choice.choose(undefined);
    expect(choice.snapshot()).toMatchObject({ busy: true, forgetFailed: true });
    await retry;
    expect(choice.snapshot()).toEqual({ bond: undefined, busy: false, temporary: false, forgetFailed: false });
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond).toBeUndefined();
});

it.each(['Fly', 'Swim'] as const)('remembers %s through rest and reload', async (movement) => {
    const store = memory();
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    await choice.choose({ ...fox, movement });
    expect(choice.snapshot().bond).toEqual({ ...fox, movement });
    await choice.choose({ ...resting, movement });
    await choice.dispose();
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond).toEqual({ ...resting, movement });
});

it.each(['Dive', null, 7])('rejects invalid companion movement %j', async (movement) => {
    const choice = new CompanionChoice(async () => memory({ ...fox, movement }));
    await choice.start();
    expect(choice.snapshot().bond).toBeUndefined();
});

it('remembers the decorated house and ordered tricks across reload until replacing the companion', async () => {
    const store = memory();
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    await choice.choose(housed);
    await choice.dispose();

    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond).toEqual(housed);
    const owl = { ...fox, object: 'owl' };
    await reopened.choose(owl);
    await reopened.dispose();

    const replaced = new CompanionChoice(async () => store);
    await replaced.start();
    expect(replaced.snapshot().bond).toEqual(owl);
});

it('refuses invalid teaching without losing the previous lesson', async () => {
    const store = memory(trained);
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    await choice.choose({ ...fox, tricks: [{ name: 'Skip', moves: [] }] });
    expect(choice.snapshot().bond).toEqual(trained);
    await choice.dispose();

    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond).toEqual(trained);
    await reopened.choose({ ...fox, tricks: [] });
    expect(reopened.snapshot().bond?.tricks).toEqual([]);
});

const jump = { name: 'Jump', moves: ['Hop'] };
it.each([
    null,
    [null],
    [{ ...jump, name: '' }],
    [{ ...jump, name: ' Jump' }],
    [{ ...jump, name: 'x'.repeat(21) }],
    [{ ...jump, moves: [] }],
    [{ ...jump, moves: ['Dive'] }],
    [{ ...jump, moves: Array(2) }],
    [{ ...jump, moves: Array(6).fill('Hop') }],
    [{ ...jump, extra: true }],
    [jump, { ...jump, name: 'jump' }],
    ['A', 'B', 'C', 'D'].map((name) => ({ ...jump, name }))
].map((tricks) => ({ tricks })))('keeps home and movement when stored tricks are malformed ($tricks)', async ({ tricks }) => {
    const bond = { ...fox, movement: 'Swim', house: cabin };
    const choice = new CompanionChoice(async () => memory({ ...bond, tricks }));
    await choice.start();
    expect(choice.snapshot().bond).toEqual(bond);
});

it.each([
    null,
    { roof: 'Round' },
    { ...cabin, extra: true },
    { ...cabin, roof: 'Tower' },
    { ...cabin, paint: 'Green' },
    { ...cabin, left: 'Bush' },
    { ...cabin, right: null }
])('preserves movement and lessons if the stored house is damaged %j', async (house) => {
    const choice = new CompanionChoice(async () => memory({ ...trained, house }));
    await choice.start();
    expect(choice.snapshot().bond).toEqual(trained);
});

it('rejects an invalid house edit before overwriting the saved design', async () => {
    const store = memory(housed);
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    await choice.choose({ ...trained, house: Object.assign({}, cabin, { extra: true }) });
    expect(choice.snapshot().bond).toEqual(housed);
    await choice.dispose();
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond).toEqual(housed);
});
