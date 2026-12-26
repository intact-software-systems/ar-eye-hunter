import { useSyncExternalStore } from 'react';

import { createRallarDataFacade } from '@shared-web/browser/rallar-data.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { readSession } from '@shared/api/auth.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import { scope } from '../table-participants.ts';
import { readLibraryPreferences, type LibraryPreferences } from './library-preferences.ts';

export function libraryOwner() {
    let principal: string | undefined;
    try {
        principal = readSession()?.clientId;
    }
    catch {
        // Browser policy can deny access to the session.
    }
    return JSON.stringify([scope.applicationId, scope.workspaceId, principal ?? null]);
}

function subscribeToOwner(refresh: () => void) {
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
}

export function useLibraryOwner() {
    return useSyncExternalStore(subscribeToOwner, libraryOwner);
}

async function openLibrary() {
    const data = createRallarDataFacade({ manager: new RepositoryManager(), resolveScopeKey: (key) => key });
    return data.open<ApiJsonValue>('rallar-table-library', {
        scope: 'app',
        sync: false,
        hydrate: 'eager',
        durability: 'write-through'
    });
}

export class LibraryStore {
    private readonly memory = new Map<string, LibraryPreferences>();
    private readonly source = openLibrary().catch(() => undefined);

    async read(owner: string) {
        const source = await this.source;
        return this.memory.get(owner) ?? readLibraryPreferences(source?.read(owner));
    }

    async save(owner: string, value: LibraryPreferences) {
        this.memory.set(owner, value);
        const source = await this.source;
        try {
            await source?.set(owner, { favorites: value.favorites, recent: value.recent.map((game) => ({ ...game })) });
        }
        catch {
            // Memory remains authoritative for this visit when quota or policy prevents persistence.
        }
    }

    async close() {
        await (await this.source)?.close();
    }
}

export const library = new LibraryStore();
if (import.meta.hot) {
    import.meta.hot.dispose(() => library.close());
}
