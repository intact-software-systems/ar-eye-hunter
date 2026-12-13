import { rallar } from '@shared-web/browser/rallar.ts';

import { WorldLibrary, type WorldSlot } from './world-library.ts';

export function createLocalLibrary() {
    const setup = rallar.setup({
        applicationId: 'fjordfall',
        workspaceId: 'default',
        apiBaseUrl: location.origin,
        start: { restoreSession: false, connect: false, refreshRooms: false, refreshPeople: false }
    });
    return new WorldLibrary({
        nextId: () => crypto.randomUUID(),
        now: Date.now,
        exclusive: (operation) => navigator.locks.request('fjordfall-worlds', operation),
        open: async (hydrate) => {
            await setup;
            // WorldLibrary must see rejected saves to offer recovery and prevent overwrites.
            return rallar.data.open<WorldSlot>('worlds', {
                dbName: 'fjordfall',
                scope: 'app',
                durability: 'write-through',
                hydrate,
                sync: false
            });
        }
    });
}
