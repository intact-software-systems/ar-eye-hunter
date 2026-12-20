import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';

import {
    defaultExplorer,
    explorerLooks,
    type Explorer
} from '../../../../../apps/fjordfall/src/controls/explorer/explorer.ts';
import { readDevicePreferences, writeDevicePreference } from '../../../../../apps/fjordfall/src/controls/persistence/device-preferences.ts';

it('defaults wildlife on and remembers quiet play independently of other preferences across reopen', async () => {
    const initial = await readDevicePreferences();
    expect(initial.wildlife).toBe(true);

    await writeDevicePreference({ key: 'wildlife', value: false });
    await writeDevicePreference({ key: 'theme', value: 'Light' });
    expect(await readDevicePreferences()).toEqual({ ...initial, wildlife: false, theme: 'Light' });

    await writeDevicePreference({ key: 'wildlife', value: true });
    expect(await readDevicePreferences()).toEqual({ ...initial, theme: 'Light' });
});

it('reopens a custom explorer independently of the other controls on this device', async () => {
    const initial = await readDevicePreferences();
    expect(initial.explorer).toEqual(defaultExplorer);
    const value: Explorer = { ...explorerLooks.Fox, coat: 'Gold', skin: 'Peach', hair: 'Bare' };
    await writeDevicePreference({ key: 'explorer', value });
    expect(await readDevicePreferences()).toEqual({ ...initial, explorer: value });
});

it('restores only supported Advanced tasks once from device storage', async () => {
    const store = await rallar.data.open<readonly string[]>('controls', {
        dbName: 'fjordfall-controls',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
    try {
        await store.set('advanced', ['build', 'paper', 'other', 'build']);
    }
    finally {
        await store.close();
    }
    expect((await readDevicePreferences()).advanced).toEqual(['build']);
    await writeDevicePreference({ key: 'advanced', value: [] });
    expect((await readDevicePreferences()).advanced).toEqual([]);
});
