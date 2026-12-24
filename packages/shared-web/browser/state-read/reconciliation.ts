import * as clientCoMemberViews from '@shared-web/browser/state-cache/client-co-member-views-repository.ts';
import type { ClientCoMemberView, ClientSnapshot } from '@shared/api/client-types.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { readConfiguredValue } from '@shared/cache/RepositoryManager.ts';
import * as clientSnapshots from '@shared/repository/client-state-snapshots-repository.ts';
import * as groupSnapshots from '@shared/repository/group-state-snapshots-repository.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { RallarRoomStateStorePort } from '../rooms/room-state-store.ts';
import { emitBrowserStateReadDiagnostic } from './diagnostics.ts';

export type StateSnapshotCollectionObservations = Readonly<{
    clients: readonly ClientSnapshot[];
    coMemberViews: readonly ClientCoMemberView[];
    groups: readonly GroupSnapshot[];
}>;

export function captureStateSnapshotCollectionObservations(
    scope: StateScope
): StateSnapshotCollectionObservations {
    return {
        clients: readConfiguredSnapshots(clientSnapshots.getAllClientStateSnapshots).filter(
            (snapshot) => isScope(snapshot.principal, scope)
        ),
        coMemberViews: readConfiguredSnapshots(clientCoMemberViews.getAllClientCoMemberViews).filter(
            (view) => isScope(view, scope)
        ),
        groups: readConfiguredSnapshots(groupSnapshots.getAllGroupStateSnapshots).filter((snapshot) =>
            isScope(snapshot.group, scope)
        )
    };
}

function readConfiguredSnapshots<T>(read: () => T[]): T[] {
    return readConfiguredValue(read) ?? [];
}

export function reconcileCompleteStateSnapshotCollections(
    observations: StateSnapshotCollectionObservations,
    currentClients: readonly ClientSnapshot[],
    currentGroups: readonly GroupSnapshot[]
): void {
    const currentClientIds = new Set(
        currentClients.map((snapshot) => snapshot.principal.principalId)
    );
    for (const observed of observations.clients) {
        if (!currentClientIds.has(observed.principal.principalId)) {
            emitReconciliation(
                'client',
                clientSnapshots.removeClientStateSnapshotIfUnchanged(observed.principal, observed)
            );
        }
    }
    for (const observed of observations.coMemberViews) {
        if (!currentClientIds.has(observed.principalId)) {
            emitReconciliation(
                'client',
                clientCoMemberViews.removeClientCoMemberViewIfUnchanged(observed, observed)
            );
        }
    }

    const currentGroupIds = new Set(currentGroups.map((snapshot) => snapshot.group.groupId));
    for (const observed of observations.groups) {
        if (!currentGroupIds.has(observed.group.groupId)) {
            emitReconciliation(
                'group',
                groupSnapshots.removeGroupStateSnapshotIfUnchanged(observed.group, observed)
            );
        }
    }
}

function emitReconciliation(feature: 'client' | 'group', removed: boolean): void {
    emitBrowserStateReadDiagnostic({
        name: 'rallar.browser.state-read',
        feature,
        operation: 'collection',
        result: removed ? 'removed' : 'preserved',
        durationMs: 0
    });
}

function isScope(
    ref: Readonly<{ applicationId: string; workspaceId?: string; }>,
    scope: StateScope
): boolean {
    return ref.applicationId === scope.applicationId && ref.workspaceId === scope.workspaceId;
}

export async function clearDeniedRoomIfUnchanged(
    store: RallarRoomStateStorePort,
    room: GroupRef,
    observed: GroupSnapshot | undefined
): Promise<boolean> {
    if (groupSnapshots.findGroupStateSnapshotByRef(room) !== observed) {
        return false;
    }
    store.clearCurrentRoomIfMatches(room, true);
    if (observed) {
        await removeMissingRoomSnapshot(room, observed);
    }
    return true;
}

export async function removeMissingRoomSnapshot(roomRef: GroupRef, observed: GroupSnapshot): Promise<void> {
    const removed = groupSnapshots.removeGroupStateSnapshotIfUnchanged(roomRef, observed);
    emitBrowserStateReadDiagnostic({
        name: 'rallar.browser.state-read',
        feature: 'group',
        operation: 'point',
        result: removed ? 'removed' : 'preserved',
        durationMs: 0
    });
    await groupSnapshots.waitForGroupStateSnapshotChangesIdle();
}

/**
 * Shows a room the page has lost as the server ended it, unless the cache holds a later snapshot. It writes the cache
 * alone: hydrating would point the page's state at this room's scope, away from the rooms it is still in. The room is
 * lost also when the cache cannot take the snapshot, so that is told and not thrown.
 */
export function acceptEndedRoomSnapshot(ended: GroupSnapshot): void {
    try {
        groupSnapshots.setGroupStateSnapshot(ended);
    }
    catch (error) {
        console.warn('Showing an ended room failed', toError(error));
    }
}
