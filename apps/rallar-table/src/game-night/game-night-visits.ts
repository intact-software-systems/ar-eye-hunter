import { useEffect, useMemo, useState } from 'react';

import { createRallarDataFacade, type RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';

import { scope } from '../table-participants.ts';
import { gameNightNavigation, type RoomVisitKind } from './game-night-navigation.ts';

const data = createRallarDataFacade({
    manager: new RepositoryManager(),
    resolveScopeKey: () => JSON.stringify([scope.applicationId, scope.workspaceId])
});

function openVisits(kind: RoomVisitKind) {
    return data.open<number>(kind + '-visits', {
        scope: 'app',
        sync: true,
        hydrate: 'eager',
        durability: 'write-through',
        isValid: Number.isSafeInteger
    });
}

export interface RoomVisit {
    readonly groupId: string;
    /** Undefined for a visit that only this tab knows. */
    readonly atEpochMs: number | undefined;
}

export function useRoomVisits(enabled: boolean, kind: RoomVisitKind): readonly string[] {
    const visits = useDatedRoomVisits(enabled, kind);
    return useMemo(() => visits.map(({ groupId }) => groupId), [visits]);
}

export function useDatedRoomVisits(enabled: boolean, kind: RoomVisitKind): readonly RoomVisit[] {
    const [visits, setVisits] = useState<readonly RoomVisit[]>([]);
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
    const paused = gameNightNavigation.getPausedVisit(kind);
    return useMemo(() => {
        if (!enabled) {
            return [];
        }
        return paused && !visits.some(({ groupId }) => groupId === paused)
            ? [{ groupId: paused, atEpochMs: undefined }, ...visits]
            : visits;
    }, [enabled, paused, visits]);
}

function toRecentVisits(store: RallarDataStore<number>): readonly RoomVisit[] {
    return store.readEntries().filter(([id]) => validateRallarRouteId(id).ok)
        .sort(([, a], [, b]) => b - a).map(([groupId, atEpochMs]) => ({ groupId, atEpochMs }));
}

export async function writeRoomVisit(kind: RoomVisitKind, groupId: string, visitedAt: number) {
    try {
        await (await openVisits(kind)).set(groupId, visitedAt);
    }
    catch {
        // A quota failure must not prevent an admitted guest from playing in this tab.
        gameNightNavigation.keepInTab(kind, groupId);
    }
}

export async function forgetRoomVisit(kind: RoomVisitKind, groupId: string) {
    gameNightNavigation.forget(kind, groupId);
    try {
        await (await openVisits(kind)).delete(groupId);
    }
    catch {
        // A stale shortcut still requires a valid guest grant before a room opens.
    }
}

if (import.meta.hot) {
    import.meta.hot.dispose(() => data.closeScope('app'));
}
