import * as clientCoMemberViewsRepository from '@shared-web/browser/state-cache/client-co-member-views-repository.ts';
import { toClientCoMemberView, type ClientCoMemberView, type ClientSnapshot } from '@shared/api/client-types.ts';
import { compareGroupCausalRevision } from '@shared/api/group-client-views.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { isRoomDirectorLeaseRenewal } from '@shared/api/room-directors/room-director-lease.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import * as clientStateSnapshotsRepository from '@shared/repository/client-state-snapshots-repository.ts';
import {
    isGroupSnapshotLeaseAdvance,
    toGroupSnapshotWithLaterLeases
} from '@shared/repository/group-state-snapshot-revision.ts';
import * as groupStateSnapshotsRepository from '@shared/repository/group-state-snapshots-repository.ts';
import { StateSnapshotRevisionConflictError } from '@shared/repository/state-snapshot-revision.ts';

export interface GroupStateSnapshotAdoptionOptions {
    readonly rereadGroupSnapshots?: (
        scope: StateScope
    ) => Promise<readonly GroupSnapshot[]>;
    readonly assertCanMutate?: () => void;
}

/** The caller keeps its own full snapshot; every other principal is held only as its co-member view. */
export function acceptClientStateSnapshots(
    snapshots: readonly ClientSnapshot[],
    scope: StateScope,
    ownPrincipalId: string
): boolean {
    const inScope = snapshots.filter((snapshot) => isSameStateScope(snapshot.principal, scope));
    const own = inScope.filter((snapshot) => snapshot.principal.principalId === ownPrincipalId);
    const coMembers = inScope.filter((snapshot) => snapshot.principal.principalId !== ownPrincipalId);
    const isOwnUpdated = clientStateSnapshotsRepository.setClientStateSnapshots(own);
    const isCoMemberUpdated = acceptClientCoMemberViews(coMembers.map(toClientCoMemberView), scope);
    return isOwnUpdated || isCoMemberUpdated;
}

export function acceptClientCoMemberViews(
    views: readonly ClientCoMemberView[],
    scope: StateScope
): boolean {
    return clientCoMemberViewsRepository.setClientCoMemberViews(
        views.filter((view) => isSameStateScope(view, scope))
    );
}

export async function acceptGroupStateSnapshotsOrRecompute(
    snapshots: readonly GroupSnapshot[],
    scope: StateScope,
    options: GroupStateSnapshotAdoptionOptions = {}
): Promise<boolean> {
    try {
        return acceptGroupStateSnapshots(snapshots, scope, options.assertCanMutate);
    }
    catch (error) {
        if (
            error instanceof
                groupStateSnapshotsRepository.GroupStateSnapshotIncomparableError
        ) {
            if (!options.rereadGroupSnapshots) {
                throw error;
            }
            const reread = await options.rereadGroupSnapshots(scope);
            acceptGroupStateSnapshots(reread, scope, options.assertCanMutate);
            const accepted = snapshots.filter((snapshot) => isGroupSnapshotInScope(snapshot, scope));
            for (const incoming of accepted) {
                const recovered = groupStateSnapshotsRepository
                    .findGroupStateSnapshotByRef(incoming.group);
                if (
                    !recovered ||
                    !['equal', 'dominates'].includes(compareGroupCausalRevision(
                        recovered.causalRevision,
                        incoming.causalRevision
                    ))
                ) {
                    throw error;
                }
            }
            return true;
        }
        throw error;
    }
}

export async function acceptAuthoritativeGroupStateSnapshot(
    snapshot: GroupSnapshot,
    scope: StateScope,
    options: GroupStateSnapshotAdoptionOptions = {}
): Promise<boolean> {
    if (!isGroupSnapshotInScope(snapshot, scope)) {
        return false;
    }
    const observed = groupStateSnapshotsRepository.findGroupStateSnapshotByRef(snapshot.group);
    try {
        const changed = await acceptGroupStateSnapshotsOrRecompute([snapshot], scope, options);
        if (!changed && observed) {
            options.assertCanMutate?.();
            groupStateSnapshotsRepository.refreshGroupStateSnapshotIfUnchanged(observed, snapshot);
        }
        return changed;
    }
    catch (error) {
        if (!(error instanceof StateSnapshotRevisionConflictError)) {
            throw error;
        }
        const current = groupStateSnapshotsRepository.findGroupStateSnapshotByRef(
            snapshot.group
        );
        if (
            current === undefined ||
            compareGroupCausalRevision(current.causalRevision, snapshot.causalRevision) !== 'equal'
        ) {
            throw error;
        }
        options.assertCanMutate?.();
        if (
            groupStateSnapshotsRepository.replaceGroupStateSnapshotIfUnchanged(
                current,
                snapshot
            )
        ) {
            return true;
        }
        return await acceptGroupStateSnapshotsOrRecompute(
            [snapshot],
            scope,
            options
        );
    }
}

export interface AuthoritativeGroupLeaseAcquisition {
    readonly expected: GroupSnapshot;
    readonly acquired: GroupSnapshot;
    readonly scope: StateScope;
    assertCanMutate(): void;
}

/** Only the current authenticated acquisition owner may adopt different same-tuple lease facts. */
export function acceptAuthoritativeGroupLeaseAdvance(input: AuthoritativeGroupLeaseAcquisition): boolean {
    if (
        !isGroupSnapshotInScope(input.acquired, input.scope) ||
        !isGroupSnapshotLeaseAdvance(input.expected, input.acquired)
    ) {
        return false;
    }
    input.assertCanMutate();
    if (groupStateSnapshotsRepository.findGroupStateSnapshotByRef(input.expected.group) !== input.expected) {
        return false;
    }
    return groupStateSnapshotsRepository.replaceGroupStateSnapshotIfUnchanged(input.expected, input.acquired);
}

export function isSameStateScope(
    left: Readonly<{ applicationId: string; workspaceId?: string; }>,
    right: Readonly<{ applicationId: string; workspaceId?: string; }>
): boolean {
    return left.applicationId === right.applicationId &&
        (left.workspaceId ?? '') === (right.workspaceId ?? '');
}

function acceptGroupStateSnapshots(
    snapshots: readonly GroupSnapshot[],
    scope: StateScope,
    assertCanMutate?: () => void
): boolean {
    assertCanMutate?.();
    const inScope = snapshots.filter((snapshot) => isGroupSnapshotInScope(snapshot, scope));
    const isAnyUpdated = groupStateSnapshotsRepository.setGroupStateSnapshots(inScope);
    for (const snapshot of inScope) {
        adoptLaterDirectorLease(snapshot);
    }
    return isAnyUpdated;
}

/**
 * A director's renewal raises no revision, so a read of a room the page already holds can still show the director live
 * where the held snapshot does not. Such a read gives its later leases; without a later director lease it gives none, as
 * only an acquisition owner may renew the sessions of a held room.
 */
function adoptLaterDirectorLease(read: GroupSnapshot): void {
    const held = groupStateSnapshotsRepository.findGroupStateSnapshotByRef(read.group);
    if (held === undefined) {
        return;
    }
    const renewed = toGroupSnapshotWithLaterLeases(held, read);
    if (isRoomDirectorLeaseRenewal(held.group.metadata, renewed.group.metadata)) {
        groupStateSnapshotsRepository.replaceGroupStateSnapshotIfUnchanged(held, renewed);
    }
}

function isGroupSnapshotInScope(
    snapshot: GroupSnapshot,
    scope: StateScope
): boolean {
    return isSameStateScope(snapshot.group, scope);
}
