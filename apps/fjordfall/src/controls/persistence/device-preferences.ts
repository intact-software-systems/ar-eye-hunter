import { rallar } from '@shared-web/browser/rallar.ts';

import { decodeExplorer, type Explorer } from '../explorer/explorer.ts';
import {
    decodeTheme,
    decodeTouchLayout,
    type Theme,
    type TouchLayout
} from '../input/touch-layout.ts';
import { decodeWorkspace, type WorkspaceLayout } from '../settings/workspace-layout.ts';
import { decodeSoundSettings, type SoundSettings } from '../sound-bank.ts';

const tasks = ['placement', 'paper', 'sculpture', 'build'] as const;
export type ToolTask = typeof tasks[number];

function decodeAdvanced(value: unknown) {
    return tasks.filter((task) => Array.isArray(value) && value.includes(task));
}

export interface DeviceChoices {
    readonly advanced: readonly ToolTask[];
    readonly explorer: Explorer;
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
            advanced: decodeAdvanced(await store.get('advanced')),
            explorer: decodeExplorer(await store.get('explorer')),
            sound: decodeSoundSettings(await store.get('sound')),
            workspace: decodeWorkspace(await store.get('workspace')),
            touch: decodeTouchLayout(await store.get('touch')),
            theme: decodeTheme(await store.get('theme')),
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
