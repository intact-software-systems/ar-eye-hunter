import { IDBFactory } from 'fake-indexeddb';
import {
    expect,
    it,
    vi
} from 'vitest';

import {
    CompanionChoice,
    favouriteInteraction,
    growthStage,
    haveMet,
    interactWithCompanion,
    waterGarden,
    type CompanionBond,
    type CompanionHouse
} from '../../../../apps/fjordfall/src/world/companion-choice.ts';
import { chooseTrick, clearTrickPreference, forgetTrick } from '../../../../apps/fjordfall/src/world/trick-preference.ts';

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
const owl = { ...fox, object: 'owl' };
const visitor = { ...fox, world: 'fjord' };

it('lets two friends learn different favourites from the same tricks across visits without changing affection', async () => {
    const store = memory();
    const first = new CompanionChoice(async () => store);
    await first.start();
    await first.choose(chooseTrick(friend, 'Jump'));
    expect(first.snapshot().bond?.trickPreference?.favourite).toBeUndefined();
    const twin = { ...friend, object: 'twin' };
    await first.choose(chooseTrick(chooseTrick(twin, 'Double'), 'Double'));
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond?.trickPreference?.favourite).toBe('Double');
    const original = reopened.snapshot().friends[0];
    await reopened.choose(chooseTrick(original, 'Jump'));
    const { bond, friends } = reopened.snapshot();
    expect(bond?.trickPreference?.favourite).toBe('Jump');
    expect(friends[0].trickPreference?.favourite).toBe('Double');
    expect(clearTrickPreference(bond!)).toEqual(friend);
});

it('switches after two successive choices and forgets a deleted trick even when taught again', () => {
    const jump = chooseTrick(chooseTrick(trained, 'Jump'), 'Jump');
    expect(chooseTrick(jump, 'Jump')).toBe(jump);
    const once = chooseTrick(jump, 'Double');
    expect(once.trickPreference?.favourite).toBe('Jump');
    expect(chooseTrick(chooseTrick(once, 'Jump'), 'Double').trickPreference?.favourite).toBe('Jump');
    const twice = chooseTrick(once, 'Double');
    expect(twice.trickPreference?.favourite).toBe('Double');
    expect(forgetTrick(twice, 'Jump').trickPreference?.favourite).toBe('Double');
    const forgotten = forgetTrick(twice, 'Double');
    expect(forgotten.tricks?.map((trick) => trick.name)).toEqual(['Jump', 'The little fox dance']);
    expect(chooseTrick({ ...forgotten, tricks: trained.tricks }, 'Double').trickPreference?.favourite).toBeUndefined();
    expect(clearTrickPreference(twice)).toEqual(trained);
});

it('keeps a new trick book free of unseen preferences when the first read arrives late', async () => {
    const store = memory(chooseTrick(chooseTrick(friend, 'Jump'), 'Jump'));
    const choice = new CompanionChoice(async () => store);
    const tricks = [{ name: 'New', moves: ['Hop'] }] as const;
    await Promise.all([choice.start(), choice.choose({ ...fox, tricks })]);
    expect(choice.snapshot().bond).toEqual({ ...friend, ...fox, tricks });
});

it('keeps the trick book when a preference goes stale and rejects unknown favourites on write', async () => {
    const stale = { ...friend, trickPreference: { last: 'Jump', favourite: 'Unknown' } };
    const choice = new CompanionChoice(async () => memory(stale));
    await choice.start();
    expect(choice.snapshot().bond).toEqual(friend);
    await choice.choose(stale);
    expect(choice.snapshot().bond).toEqual(friend);
});

function memory(initial?: object | null) {
    const values = new Map<string, object | null | undefined>([['companion', initial]]);
    return {
        hydrate: async () => {},
        get: async (key: string) => values.get(key),
        set: async (key: string, value: CompanionBond) => {
            values.set(key, value);
        },
        delete: async (key: string) => values.delete(key),
        close: async () => true
    };
}

it('restores a companion after reload when Web Locks are unavailable', async () => {
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('indexedDB', new IDBFactory());
    try {
        const store = memory();
        const first = new CompanionChoice(async () => store);
        await first.start();
        await first.choose(fox);
        await first.dispose();

        const reopened = new CompanionChoice(async () => store);
        await reopened.start();
        expect(reopened.snapshot()).toMatchObject({ bond: fox, temporary: false });
        await reopened.dispose();
    }
    finally {
        vi.unstubAllGlobals();
    }
});

it.each(['edit', 'forget'])('protects a new friend against a stale tab trying to %s', async (action) => {
    const store = memory(fox);
    const first = new CompanionChoice(async () => store);
    const stale = new CompanionChoice(async () => store);
    await Promise.all([first.start(), stale.start()]);
    await first.choose(owl);
    await stale.choose(action === 'edit' ? { ...fox, personality: 'Shy' } : undefined);
    expect(await store.get('companion')).toEqual({ ...owl, friends: [resting] });
    expect(stale.snapshot()).toMatchObject({ temporary: true, conflict: true });
});

it('does not resurrect a forgotten friend through a stale second tab', async () => {
    const store = memory(fox);
    const first = new CompanionChoice(async () => store);
    const stale = new CompanionChoice(async () => store);
    await Promise.all([first.start(), stale.start()]);
    await first.choose(undefined);
    await stale.choose(friend);
    await stale.choose(trained);
    expect(await store.get('companion')).toBeUndefined();
    expect(stale.snapshot()).toMatchObject({ bond: trained, temporary: true, conflict: true });
});

it('serializes competing updates from two tabs around the comparison and save', async () => {
    const store = memory(fox);
    const first = new CompanionChoice(async () => store);
    const second = new CompanionChoice(async () => store);
    await Promise.all([first.start(), second.start()]);
    await Promise.all([first.choose(owl), second.choose(visitor)]);
    const tabs = [first.snapshot(), second.snapshot()];
    expect(tabs.filter((tab) => tab.conflict)).toHaveLength(1);
    expect(await store.get('companion')).toEqual({ ...tabs.find((tab) => !tab.conflict)?.bond, friends: [resting] });
});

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
    expect(reopened.snapshot()).toEqual({ bond: resting, friends: [], busy: false, conflict: false, temporary: false, forgetFailed: false });
});

it('ignores a stale read and drains edits through forget before closing', async () => {
    const store = memory(fox);
    const delayed = Promise.withResolvers<void>();
    const choice = new CompanionChoice(async () => ({
        ...store,
        get: async (key) => {
            await delayed.promise;
            return store.get(key);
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
    expect(choice.snapshot()).toEqual({ bond: fox, friends: [], busy: false, conflict: false, temporary: true, forgetFailed: false });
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
    expect(choice.snapshot()).toEqual({ bond: friend, friends: [], busy: false, conflict: false, temporary: true, forgetFailed: false });
    writable = true;
    const travelling = { ...friend, travelling: true };
    await choice.choose(travelling);
    expect(choice.snapshot()).toEqual({ bond: travelling, friends: [], busy: false, conflict: false, temporary: false, forgetFailed: false });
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
    expect(choice.snapshot()).toEqual({ bond: undefined, friends: [], busy: false, conflict: false, temporary: true, forgetFailed: true });
    const stale = new CompanionChoice(async () => store);
    await stale.start();
    expect(stale.snapshot().bond).toEqual(fox);
    writable = true;
    const retry = choice.choose(undefined);
    expect(choice.snapshot()).toMatchObject({ busy: true, forgetFailed: true });
    await retry;
    expect(choice.snapshot()).toEqual({ bond: undefined, friends: [], busy: false, conflict: false, temporary: false, forgetFailed: false });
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

it('keeps personality, interactions, house and tricks when a second companion joins', async () => {
    const store = memory();
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    await choice.choose(friend);
    await choice.dispose();

    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond).toEqual(friend);
    await reopened.choose(owl);
    await reopened.dispose();

    const switched = new CompanionChoice(async () => store);
    await switched.start();
    expect(switched.snapshot()).toMatchObject({ bond: owl, friends: [friend] });
    await switched.choose({ ...switched.snapshot().friends[0], travelling: true });
    expect(switched.snapshot()).toMatchObject({
        bond: { ...friend, travelling: true },
        friends: [{ ...owl, travelling: false }]
    });
});

it('keeps rapid edits and distinct worlds with the same object id while a read is pending', async () => {
    const store = memory(friend);
    const choice = new CompanionChoice(async () => store);
    const swimming = { ...visitor, movement: 'Swim' } as const;
    const edits = [choice.start(), choice.choose(owl), choice.choose(visitor), choice.choose(swimming)];
    expect(choice.snapshot().bond).toEqual(swimming);
    await choice.dispose();
    await Promise.all(edits);
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot()).toMatchObject({
        bond: swimming,
        friends: [{ ...owl, travelling: false }, friend]
    });
});

it('reads the saved family before writing after a failed initial load', async () => {
    const store = memory({ ...owl, friends: [friend] });
    let offline = true;
    const choice = new CompanionChoice(async () => ({
        ...store,
        get: async (key) => {
            if (offline) {
                throw Error('unavailable');
            }
            return store.get(key);
        }
    }));
    await choice.start();
    await choice.choose(visitor);
    expect(choice.snapshot().temporary).toBe(true);
    offline = false;
    await choice.choose(visitor);
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot()).toMatchObject({
        bond: visitor,
        friends: [{ ...owl, travelling: false }, friend]
    });
});

it('keeps unseen memories when choosing the same fox before loading, without blocking later house removal', async () => {
    const store = memory(friend);
    const choice = new CompanionChoice(async () => store);
    const loading = choice.start();
    const edit = choice.choose(fox);
    await Promise.all([loading, edit]);
    expect(choice.snapshot().bond).toEqual({ ...friend, travelling: true });
    const { house, ...withoutHouse } = friend;
    await choice.choose(withoutHouse);
    expect(await store.get('companion')).toEqual(withoutHouse);
});

it('forgets a choice made while loading without resurrecting it or dropping another saved friend', async () => {
    const store = memory({ ...owl, friends: [friend] });
    const choice = new CompanionChoice(async () => store);
    await Promise.all([choice.start(), choice.choose(owl), choice.choose(undefined)]);
    expect(choice.snapshot()).toMatchObject({ bond: friend, friends: [] });
    expect(await store.get('companion')).toEqual(friend);
});

it('retries only the failed removal and promotes a resting friend without erasing its memories', async () => {
    const store = memory({ ...visitor, friends: [friend, { ...owl, travelling: false }] });
    let blocked = true;
    const choice = new CompanionChoice(async () => ({
        ...store,
        set: async (key, value) => {
            if (blocked) {
                throw Error('quota');
            }
            await store.set(key, value);
        }
    }));
    await choice.start();
    await choice.choose(undefined);
    expect(choice.snapshot()).toMatchObject({ bond: friend, forgetFailed: true, temporary: true });
    blocked = false;
    await choice.choose(undefined);
    expect(choice.snapshot().forgetFailed).toBe(false);
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot()).toMatchObject({ bond: friend, friends: [{ ...owl, travelling: false }] });
    await reopened.choose(undefined);
    expect(await store.get('companion')).toEqual({ ...owl, travelling: false });
    await reopened.choose(undefined);
    expect(await store.get('companion')).toBeUndefined();
});

it('deduplicates damaged saves, repairs individual memories and keeps only one traveller', async () => {
    const store = memory({
        ...visitor,
        friends: [null, visitor, { ...friend, house: 'broken' }, fox, { ...owl, friends: [fox] }, owl]
    });
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    expect(choice.snapshot().friends).toEqual([
        { ...trained, personality: friend.personality, affection: friend.affection },
        { ...owl, travelling: false }
    ]);
});

it('recovers a resting friend if only the active identity is corrupt', async () => {
    const choice = new CompanionChoice(async () => memory({ ...fox, object: 'self', friends: [friend] }));
    await choice.start();
    expect(choice.snapshot()).toMatchObject({ bond: friend, friends: [] });
});

it('remembers an introduction once across switches and reopening, independently of drawing names', async () => {
    const store = memory({ ...owl, friends: [friend, { ...visitor, travelling: false }] });
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    await choice.introduce(friend);
    expect(choice.snapshot().bond?.met).toEqual(['forest:fox']);
    expect(haveMet(choice.snapshot().bond!, visitor)).toBe(false);
    await choice.choose({ ...friend, travelling: true });
    const { bond, friends } = choice.snapshot();
    expect(haveMet(bond!, friends[0])).toBe(true);
    const renamed = { ...bond!, name: 'Pip' };
    expect(haveMet(friends[0], renamed)).toBe(true);
    expect(haveMet(friends[0], { ...renamed, object: 'another' })).toBe(false);
    await choice.introduce(friends[0]);
    expect(choice.snapshot().bond?.met).toBeUndefined();
    await choice.dispose();
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(haveMet(reopened.snapshot().bond!, reopened.snapshot().friends[0])).toBe(true);
    await reopened.choose(undefined);
    expect(reopened.snapshot().bond).toEqual({ ...owl, travelling: false });
    await reopened.choose({ ...friend, travelling: true });
    expect(haveMet(reopened.snapshot().bond!, reopened.snapshot().friends[0])).toBe(false);
});

it('accepts only a travelling companion and a different, valid resting friend in its roster', async () => {
    const choice = new CompanionChoice(async () => memory({ ...owl, friends: [friend] }));
    await choice.start();
    const before = choice.snapshot();
    for (const invalid of [fox, { ...owl, travelling: false }, { ...visitor, travelling: false }]) {
        await choice.introduce(invalid);
        expect(choice.snapshot()).toBe(before);
    }
    await choice.choose({ ...owl, travelling: false });
    await choice.introduce(friend);
    expect(choice.snapshot().bond?.met).toBeUndefined();
});

it('keeps a temporary introduction until the next successful save and rejects a repeated meeting', async () => {
    const store = memory({ ...owl, friends: [friend] });
    let blocked = true;
    const choice = new CompanionChoice(async () => ({
        ...store,
        set: async (key, value) => {
            if (blocked) {
                throw Error('quota');
            }
            await store.set(key, value);
        }
    }));
    await choice.start();
    await choice.introduce(friend);
    const result = choice.snapshot();
    expect(result.temporary).toBe(true);
    expect(haveMet(result.bond!, friend)).toBe(true);
    await choice.introduce(friend);
    expect(choice.snapshot()).toBe(result);
    blocked = false;
    await choice.choose(owl);
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(haveMet(reopened.snapshot().bond!, friend)).toBe(true);
});

it('repairs damaged introductions without retaining self, duplicate, reversed or missing peers', async () => {
    const store = memory({
        ...owl,
        met: ['forest:fox', 'forest:fox', 'forest:owl', 3, 'missing:peer'],
        friends: [{ ...friend, met: ['forest:owl'] }, { ...visitor, met: false }]
    });
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    expect(choice.snapshot()).toMatchObject({ bond: { ...owl, met: ['forest:fox'] } });
    expect(choice.snapshot().friends).toEqual([friend, { ...visitor, travelling: false }]);
});

it('does not restore a forgotten introduction if the same drawing rejoins before the first read', async () => {
    const store = memory({ ...owl, met: ['forest:fox'], friends: [friend] });
    const choice = new CompanionChoice(async () => store);
    await Promise.all([choice.start(), choice.choose(fox), choice.choose(undefined), choice.choose(fox)]);
    const { bond, friends } = choice.snapshot();
    expect(haveMet(bond!, friends[0])).toBe(false);
});

it('remembers a favourite walking place across switches, pauses it and clears it independently', async () => {
    const store = memory();
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    const walker = { ...resting, house: cabin };
    const outing = { x: -4.25, z: 3.5, paused: false };
    await choice.choose({ ...walker, outing });
    await choice.choose(owl);
    await choice.dispose();

    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().friends).toEqual([{ ...walker, outing }]);
    await reopened.choose(fox);
    expect(reopened.snapshot().bond).toEqual({ ...walker, travelling: true, outing });
    const paused = { ...walker, outing: { ...outing, paused: true } };
    await reopened.choose(paused);
    await reopened.dispose();

    const returned = new CompanionChoice(async () => store);
    await returned.start();
    expect(returned.snapshot().bond).toEqual(paused);
    await returned.choose(walker);
    expect(await store.get('companion')).toEqual({ ...walker, friends: [{ ...owl, travelling: false }] });
});

it.each([
    null,
    { x: 2, z: 3 },
    { x: '3', z: 1, paused: false },
    { x: NaN, z: 0, paused: false },
    { x: 0, z: Infinity, paused: true },
    { x: 0, z: -1001, paused: false },
    { x: 2, z: 0, paused: 'true' },
    { x: 1, z: 2, paused: false, extra: true }
])('discards only the damaged walking place %j', async (outing) => {
    const choice = new CompanionChoice(async () => memory({ ...owl, friends: [{ ...friend, outing }] }));
    await choice.start();
    expect(choice.snapshot().friends).toEqual([friend]);
});

it('rejects an invalid walking place edit without replacing the saved spot', async () => {
    const walker = { ...resting, outing: { x: 1, z: 2, paused: false } };
    const store = memory(walker);
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    await choice.choose({ ...walker, outing: { ...walker.outing, x: Infinity } });
    expect(choice.snapshot().bond).toEqual(walker);
    expect(await store.get('companion')).toEqual(walker);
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

it('waters a plant to bloom without turning on companion growth or changing its memories', () => {
    const sprout = waterGarden(friend);
    const bud = waterGarden(sprout);
    const bloom = waterGarden(bud);
    expect(sprout).toEqual({ ...friend, garden: 'Sprout' });
    expect(bud).toEqual({ ...friend, garden: 'Bud' });
    expect(bloom).toEqual({ ...friend, garden: 'Bloom' });
    expect(waterGarden(bloom)).toBe(bloom);
    expect(growthStage(bloom)).toBeUndefined();
});

it('keeps each garden across switches, house removal and reopening until explicitly cleared', async () => {
    const store = memory();
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    const blooming = { ...owl, garden: 'Bloom' } as const;
    await choice.choose(blooming);
    const sprout = interactWithCompanion(waterGarden({ ...friend, growing: true }), 'Pet');
    expect(growthStage(sprout)).toBe('Bloom');
    const { house, ...outside } = sprout;
    await choice.choose(sprout);
    await choice.choose(outside);
    await choice.choose(owl);
    await choice.dispose();
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond).toEqual(blooming);
    expect(reopened.snapshot().friends).toEqual([{ ...outside, garden: 'Sprout' }]);
    await reopened.choose(owl);
    expect(await store.get('companion')).toEqual({ ...owl, friends: [outside] });
});

it.each([null, false, 'Tree', 2])('drops only a damaged garden %j', async (garden) => {
    const choice = new CompanionChoice(async () => memory({ ...friend, garden }));
    await choice.start();
    expect(choice.snapshot().bond).toEqual(friend);
});

it('rejects an invalid garden edit without erasing a saved bud', async () => {
    const bud = { ...friend, garden: 'Bud' } as const;
    const store = memory(bud);
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    await choice.choose(Object.assign({}, bud, { garden: 'Tree' }));
    expect(choice.snapshot().bond).toEqual(bud);
    expect(await store.get('companion')).toEqual(bud);
});

it('keeps the bed and spare chair on their chosen sides after a visit', async () => {
    const store = memory();
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    const house: CompanionHouse = { ...cabin, left: 'Bed', right: 'Chair' };
    await choice.choose({ ...friend, house });
    await choice.dispose();
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond?.house).toEqual(house);
    await reopened.dispose();
});

it('keeps a post destination by drawing identity and drops malformed addresses', async () => {
    const store = memory();
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    const courier = { ...resting, outing: { post: 'boat', paused: true } };
    await choice.choose(courier);
    await choice.dispose();
    const returned = new CompanionChoice(async () => store);
    await returned.start();
    expect(returned.snapshot().bond).toEqual(courier);
    for (const post of ['', 'a b', 1]) {
        const invalid = new CompanionChoice(async () => memory({ ...resting, outing: { post, paused: false } }));
        await invalid.start();
        expect(invalid.snapshot().bond).toEqual(resting);
    }
});

it('reads discoveries for the right friend and isolates malformed discoveries from other memories', async () => {
    const store = memory({ ...fox, discoveries: ['Sunstone'], friends: [{ ...trained, object: 'twin', discoveries: ['other'] }] });
    const first = new CompanionChoice(async () => store);
    await first.start();
    expect(first.snapshot().bond).toEqual({ ...fox, discoveries: ['Sunstone'] });
    expect(first.snapshot().friends).toEqual([{ ...trained, object: 'twin' }]);
    await first.choose({ ...fox, discoveries: ['Trout', 'Sunstone'] });
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond?.discoveries).toEqual(['Trout', 'Sunstone']);
});

it('retains a previous adventure when the first read arrives after another discovery', async () => {
    const store = memory({ ...fox, discoveries: ['Trout'] });
    const choice = new CompanionChoice(async () => store);
    await Promise.all([choice.start(), choice.choose({ ...fox, discoveries: ['Sunstone'] })]);
    expect(choice.snapshot().bond?.discoveries).toEqual(['Trout', 'Sunstone']);
});

it('keeps a single shell with the friend who found it, including after taking it off the porch', async () => {
    const store = memory(housed);
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    const house = { ...cabin, right: 'Shell' } as const;
    await choice.choose({ ...housed, house });
    expect(choice.snapshot().bond).toEqual(housed);
    const found = { ...housed, house, discoveries: ['Trout', 'Sunstone', 'Shell'] } as const;
    await choice.choose(found);
    await choice.choose({ ...found, house: { ...house, left: 'Shell' } });
    const again = new CompanionChoice(async () => store);
    await again.start();
    expect(again.snapshot().bond).toEqual(found);
    await again.choose({ ...found, house: cabin });
    expect(again.snapshot().bond).toEqual({ ...found, house: cabin });
    await again.choose({ ...fox, object: 'twin' });
    expect(again.snapshot().bond?.discoveries).toBeUndefined();
    expect(again.snapshot().friends[0]).toEqual({ ...found, house: cabin });
});

it('recovers a cabin with an orphan shell without discarding a learned trick', async () => {
    const store = memory({ ...housed, house: { ...cabin, left: 'Shell' } });
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    expect(choice.snapshot().bond).toEqual({ ...housed, house: { ...cabin, left: 'Empty' } });
});
it('reunites a favourite pair at their saved spot', async () => {
    const store = memory();
    const first = new CompanionChoice(async () => store);
    await first.start();
    await first.choose(owl);
    await first.choose(fox);
    const game = { world: fox.world, peer: owl.object, kind: 'Hide' as const, toy: null, spot: { x: 1, z: -3 } };
    await first.choose({ ...fox, game });
    const again = new CompanionChoice(async () => store);
    await again.start();
    expect(again.snapshot().bond?.game).toEqual(game);
});

it('keeps a nest picture offline and rejects an oversized replacement', async () => {
    const store = memory(housed);
    const choice = new CompanionChoice(async () => store);
    await choice.start();
    const house = { ...cabin, mural: Array(100).fill(0x2266cc) };
    await choice.choose({ ...housed, house });
    await choice.choose({ ...housed, house: { ...house, mural: Array(101).fill(0) } });
    await choice.dispose();
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond?.house).toEqual(house);
});
