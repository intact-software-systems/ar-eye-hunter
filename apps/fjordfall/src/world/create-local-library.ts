import { requestStorageLock } from '@shared-web/browser/data/request-storage-lock.ts';
import { rallar } from '@shared-web/browser/rallar.ts';

import type { WorkspaceSlot } from './storage/workspace-slot.ts';
import { WorldLibrary, type WorldSlot } from './world-library.ts';

export function createLocalLibrary() {
    const setup = rallar.setup({
        applicationId: 'fjordfall',
        workspaceId: 'default',
        apiBaseUrl: import.meta.env.VITE_RALLAR_API_BASE_URL || location.origin,
        start: { restoreSession: false, connect: false, refreshRooms: false, refreshPeople: false }
    });
    return new WorldLibrary({
        nextId: () => crypto.randomUUID(),
        now: Date.now,
        exclusive: (operation) => requestStorageLock('fjordfall-worlds', operation),
        openWorkspaces: async () => {
            await setup;
            return rallar.data.open<WorkspaceSlot>('workspaces', {
                dbName: 'fjordfall-workspaces',
                scope: 'app',
                durability: 'write-through',
                hydrate: 'lazy',
                sync: false
            });
        },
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
