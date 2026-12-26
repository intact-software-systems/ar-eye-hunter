import { useEffect, useState } from 'react';

import { createRallarDataFacade, type RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';

import { scope } from '../table-participants.ts';
import { gameNightNavigation } from './game-night-navigation.ts';

const data = createRallarDataFacade({
    manager: new RepositoryManager(),
    resolveScopeKey: () => JSON.stringify([scope.applicationId, scope.workspaceId])
});

function openVisits(kind: 'game-night' | 'party' = 'game-night') {
    return data.open<number>(kind + '-visits', {
        scope: 'app',
        sync: true,
        hydrate: 'eager',
        durability: 'write-through',
        isValid: Number.isSafeInteger
    });
}

export function useRoomVisits(enabled: boolean, kind: 'game-night' | 'party'): readonly string[] {
    const [visits, setVisits] = useState<readonly string[]>([]);
    useEffect(() => {
        if (!enabled) {
            return;
        }
        const lifetime = new AbortController();
        void openVisits(kind).then((store) => {
            if (lifetime.signal.aborted) {
                return;
            }
            const refresh = () => setVisits(toRecentVisits(store));
            const unsubscribe = store.onChange(refresh);
            lifetime.signal.addEventListener('abort', unsubscribe, { once: true });
            refresh();
        }).catch(() => {
            // Keep the tab's own paused lobby available when device storage cannot open.
        });
        return () => lifetime.abort();
    }, [enabled, kind]);
    const paused = kind === 'game-night' ? gameNightNavigation.paused : undefined;
    if (!enabled) {
        return [];
    }
    return paused && !visits.includes(paused) ? [paused, ...visits] : visits;
}

function toRecentVisits(store: RallarDataStore<number>) {
    return store.readEntries().filter(([id]) => validateRallarRouteId(id).ok)
        .sort(([, a], [, b]) => b - a).map(([id]) => id);
}

export async function writePartyVisit(groupId: string) {
    await (await openVisits('party')).set(groupId, Date.now());
}

export async function forgetPartyVisit(groupId: string) {
    await (await openVisits('party')).delete(groupId);
}

export async function writeGameNightVisit(groupId: string, visitedAt: number) {
    try {
        await (await openVisits()).set(groupId, visitedAt);
    }
    catch {
        // A quota failure must not prevent an admitted guest from playing in this tab.
        gameNightNavigation.keepInTab(groupId);
    }
}

export async function forgetGameNightVisit(groupId: string) {
    gameNightNavigation.forget(groupId);
    try {
        await (await openVisits()).delete(groupId);
    }
    catch {
        // A stale shortcut still requires a valid guest grant before the event opens.
    }
}

if (import.meta.hot) {
    import.meta.hot.dispose(() => data.closeScope('app'));
}
