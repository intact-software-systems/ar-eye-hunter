import { expect, it } from 'vitest';

import {
    CompanionChoice,
    favouriteInteraction,
    growthStage,
    interactWithCompanion,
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
const friend: CompanionBond = { ...housed, personality: 'Shy', affection: { Greet: 1, Pet: 2, Play: 3 } };

function memory(initial?: object | null) {
    const values = new Map<string, CompanionBond>();
    return {
        hydrate: async () => {},
        get: async (key: string) => values.has(key) ? values.get(key) : initial,
        set: async (key: string, value: CompanionBond) => {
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

it('keeps memories temporary after a failed write until a newer choice is saved', async () => {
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
    await choice.choose(friend);
    expect(choice.snapshot()).toEqual({ bond: friend, busy: false, temporary: true, forgetFailed: false });
    writable = true;
    const travelling = { ...friend, travelling: true };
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

it('remembers personality, interactions, house and tricks across reload until replacing the companion', async () => {
    const store = memory();
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    await choice.choose(friend);
    await choice.dispose();

    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond).toEqual(friend);
    const owl = { ...fox, object: 'owl' };
    await reopened.choose(owl);
    await reopened.dispose();

    const replaced = new CompanionChoice(async () => store);
    await replaced.start();
    expect(replaced.snapshot().bond).toEqual(owl);
});

it('starts legacy companions without a favourite and breaks ties in Greet, Pet, Play order', () => {
    expect(favouriteInteraction(housed)).toBeUndefined();
    expect(favouriteInteraction({ ...housed, affection: { Greet: 0, Pet: 0, Play: 0 } })).toBeUndefined();
    const played = interactWithCompanion(housed, 'Play');
    const petted = interactWithCompanion(played, 'Pet');
    const greeted = interactWithCompanion(petted, 'Greet');
    expect(favouriteInteraction(played)).toBe('Play');
    expect(favouriteInteraction(petted)).toBe('Pet');
    expect(favouriteInteraction(greeted)).toBe('Greet');
    expect(greeted).toEqual({ ...housed, affection: { Greet: 1, Pet: 1, Play: 1 } });
});

it('caps each interaction independently', () => {
    const busy = { ...friend, affection: { Greet: 9999, Pet: 9998, Play: 2 } };
    expect(interactWithCompanion(busy, 'Greet')).toEqual(busy);
    expect(interactWithCompanion(busy, 'Pet').affection).toEqual({ Greet: 9999, Pet: 9999, Play: 2 });
});

it.each(['Curious', 'Playful', 'Brave', 'Shy'])('recovers %s despite damaged house and tricks', async (personality) => {
    const bond = { ...fox, personality, affection: friend.affection };
    const choice = new CompanionChoice(async () => memory({ ...bond, tricks: null, house: null }));
    await choice.start();
    expect(choice.snapshot().bond).toEqual(bond);
});

it('keeps counts despite a damaged personality', async () => {
    const choice = new CompanionChoice(async () => memory({ ...friend, personality: 'Sleepy' }));
    await choice.start();
    expect(choice.snapshot().bond).toEqual({ ...housed, affection: friend.affection });
});

it.each([
    null,
    { Greet: 1, Pet: 2 },
    { Greet: -1, Pet: 2, Play: 1 },
    { Greet: 1, Pet: 0.1, Play: 1 },
    { Greet: 1, Pet: 0, Play: 10000 },
    { Greet: 1, Pet: '2', Play: 1 },
    { Greet: 1, Pet: 2, Play: 1, extra: 0 }
])('discards only malformed interaction counts %j', async (affection) => {
    const choice = new CompanionChoice(async () => memory({ ...friend, affection }));
    await choice.start();
    expect(choice.snapshot().bond).toEqual({ ...housed, personality: 'Shy' });
});

it('refuses an invalid interaction edit without overwriting the previous memories', async () => {
    const choice = new CompanionChoice(async () => memory(friend));
    await choice.start();
    await choice.choose({ ...friend, affection: { Greet: 0, Pet: NaN, Play: 1 } });
    expect(choice.snapshot().bond).toEqual(friend);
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

it('grows only when invited and counts different kinds of play, including earlier memories', () => {
    expect(growthStage(friend)).toBeUndefined();
    expect(growthStage({ ...friend, growing: true })).toBe('Bloom');
    const sprout = { ...fox, growing: true };
    expect(growthStage(sprout)).toBe('Sprout');
    const bud = interactWithCompanion(sprout, 'Greet');
    expect(growthStage(interactWithCompanion(bud, 'Greet'))).toBe('Bud');
    const petted = interactWithCompanion(bud, 'Pet');
    expect(growthStage(petted)).toBe('Bud');
    expect(growthStage(interactWithCompanion(petted, 'Play'))).toBe('Bloom');
});

it('drops a corrupt growth preference without losing the house, tricks or affection', async () => {
    const store = memory({ ...friend, growing: 'yes' });
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    expect(choice.snapshot().bond).toEqual(friend);
    await choice.dispose();
});
