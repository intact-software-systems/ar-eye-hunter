import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';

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
