import { useEffect, useState } from 'react';

import { createRallarDataFacade, type RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';

export function useFavorites(scope: string | undefined) {
    const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
    const [pending, setPending] = useState(false);
    const [error, setError] = useState('');
    const store = useFavoriteStore(scope, setSaved, setError);

    async function toggle(gameKey: string) {
        if (!store || pending) {
            return;
        }
        setPending(true);
        setError('');
        try {
            const next = new Set(saved);
            if (saved.has(gameKey)) {
                await store.delete(gameKey);
                next.delete(gameKey);
            }
            else {
                await store.set(gameKey, true);
                next.add(gameKey);
            }
            setSaved(next);
        }
        catch {
            setError('Could not save favorites. Try again.');
        }
        finally {
            setPending(false);
        }
    }

    return { saved, disabled: !store || pending, error, toggle };
}

function useFavoriteStore(
    scope: string | undefined,
    setSaved: (saved: ReadonlySet<string>) => void,
    setError: (error: string) => void
) {
    const [store, setStore] = useState<RallarDataStore<boolean>>();
    useEffect(() => {
        if (scope === undefined) {
            return;
        }
        const favorites = createRallarDataFacade({ manager: new RepositoryManager(), resolveScopeKey: (key) => key });
        const lifetime = new AbortController();
        async function open() {
            const games = await favorites.open<boolean>('arena-favorites', {
                scope,
                durability: 'write-through',
                hydrate: 'eager',
                sync: false
            });
            if (!lifetime.signal.aborted) {
                setSaved(new Set(games.keys().filter((key) => games.read(key) === true)));
                setStore(games);
            }
        }
        void open().catch(() => setError('Favorites unavailable on this browser.'));
        return () => {
            lifetime.abort();
            void favorites.closeScope(scope);
        };
    }, [scope, setSaved, setError]);

    return store;
}
