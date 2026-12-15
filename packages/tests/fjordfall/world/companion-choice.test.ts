import { expect, it } from 'vitest';

import { CompanionChoice, type CompanionBond } from '../../../../apps/fjordfall/src/world/companion-choice.ts';

const fox: CompanionBond = { world: 'forest', object: 'fox', travelling: true };
const resting = { ...fox, travelling: false };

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

it('shows a failed write as temporary until a newer choice is saved', async () => {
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
    await choice.choose(fox);
    expect(choice.snapshot()).toEqual({ bond: fox, busy: false, temporary: true, forgetFailed: false });
    writable = true;
    await choice.choose(resting);
    expect(choice.snapshot()).toEqual({ bond: resting, busy: false, temporary: false, forgetFailed: false });
    const reopened = new CompanionChoice(async () => store);
    await reopened.start();
    expect(reopened.snapshot().bond).toEqual(resting);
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
