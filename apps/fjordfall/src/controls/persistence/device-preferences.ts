import { rallar } from '@shared-web/browser/rallar.ts';

import { readSoundSettings, type SoundSettings } from '../sound-bank.ts';
import {
    readTheme,
    readTouchLayout,
    type Theme,
    type TouchLayout
} from '../touch-layout.ts';
import { readWorkspace, type WorkspaceLayout } from '../workspace-layout.ts';

export interface DeviceChoices {
    readonly sound: SoundSettings;
    readonly touch: TouchLayout;
    readonly theme: Theme;
    readonly workspace: WorkspaceLayout;
    readonly wildlife: boolean;
}

export type DeviceChange = {
    [Key in keyof DeviceChoices]: { readonly key: Key; readonly value: DeviceChoices[Key]; };
}[keyof DeviceChoices];

function openDevicePreferences() {
    return rallar.data.open<DeviceChange['value']>('controls', {
        dbName: 'fjordfall-controls',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
}

export async function readDevicePreferences(): Promise<DeviceChoices> {
    const store = await openDevicePreferences();
    try {
        return {
            sound: readSoundSettings(await store.get('sound')),
            workspace: readWorkspace(await store.get('workspace')),
            touch: readTouchLayout(await store.get('touch')),
            theme: readTheme(await store.get('theme')),
            wildlife: (await store.get('wildlife')) !== false
        };
    }
    finally {
        await store.close();
    }
}

export async function writeDevicePreference(change: DeviceChange) {
    const store = await openDevicePreferences();
    try {
        await store.set(change.key, change.value);
    }
    finally {
        await store.close();
    }
}
