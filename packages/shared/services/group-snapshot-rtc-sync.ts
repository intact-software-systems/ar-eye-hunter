import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { isGroupActive, isGroupSessionDraining, isSessionInGroup } from '@shared/api/group-client-views.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import { createAndSetBootstrapOverlays, type BootstrapOverlayPolicy } from '@shared/repository/overlay-bootstrap.ts';
import * as overlaysRepository from '@shared/repository/overlays-repository.ts';
import { isOverlayIdentity } from '@shared/repository/to-overlay-layout-identity.ts';
import { resolveBootstrapDegree } from '@shared/rtc/bootstrap-peer-selection.ts';
import type { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';

export interface BootstrapOverlayPolicyInput {
    readonly bootstrapDegree: number;
}

export interface GroupSnapshotRtcSyncPort
    extends Pick<WebRtcGroupManager, 'delete' | 'has' | 'ensureAllGroupsConnected'> {
    // Snapshot adoption waits for reconciliation, but does not read the manager's service result.
    acceptGroupUpdate(
        snapshot: GroupSnapshot
    ): Promise<void | Awaited<ReturnType<WebRtcGroupManager['acceptGroupUpdate']>>>;
}

export function resolveBootstrapOverlayPolicy(
    input: BootstrapOverlayPolicyInput | undefined,
    localSessionId: string
): BootstrapOverlayPolicy {
    return {
        localSessionId,
        bootstrapDegree: input?.bootstrapDegree ??
            resolveBootstrapDegree({})
    };
}

export function isSameBootstrapOverlayPolicy(
    left: BootstrapOverlayPolicy,
    right: BootstrapOverlayPolicy
): boolean {
    return left.localSessionId === right.localSessionId &&
        left.bootstrapDegree === right.bootstrapDegree;
}

export async function acceptGroupSnapshotUpdate(
    snapshot: GroupSnapshot,
    webRtcGroupManager: GroupSnapshotRtcSyncPort,
    bootstrapOverlayPolicy: BootstrapOverlayPolicy
): Promise<void> {
    if (!isGroupActive(snapshot)) {
        clearGroupOverlayRoles(snapshot);
        await webRtcGroupManager.delete(snapshot.group);
        await waitForGroupOverlayRolesIdle();
        return;
    }

    if (!isSessionInGroup(snapshot, bootstrapOverlayPolicy.localSessionId)) {
        clearGroupOverlayRoles(snapshot);
        if (webRtcGroupManager.has(snapshot.group)) {
            await webRtcGroupManager.delete(snapshot.group, { retainConnections: true });
        }
        else {
            await webRtcGroupManager.ensureAllGroupsConnected();
        }
        await waitForGroupOverlayRolesIdle();
        return;
    }

    reconcileGroupSnapshotAcceptedLayout({
        snapshot,
        localSessionId: bootstrapOverlayPolicy.localSessionId,
        overlayId: toScopedOverlayId(snapshot.group),
        manager: undefined
    });
    createAndSetBootstrapOverlays([snapshot], bootstrapOverlayPolicy);
    await webRtcGroupManager.acceptGroupUpdate(snapshot);
    await waitForGroupOverlayRolesIdle();
}

export interface ReconcileGroupSnapshotAcceptedLayoutInput {
    readonly snapshot: GroupSnapshot;
    readonly localSessionId: string;
    readonly overlayId: string;
    /** The repositories the layouts are held in; undefined, the page's own. */
    readonly manager: RepositoryManager | undefined;
}

/**
 * Reconciles the layout this session holds accepted with the one its room snapshot names. A session that is draining
 * in that snapshot keeps the layout it holds until it leaves, unless it holds the named layout planned: the layout
 * planned without it reaches only the sessions it names, so dropping the held one would leave the relay holding none
 * and stop it relaying mid-drain.
 */
export function reconcileGroupSnapshotAcceptedLayout(input: ReconcileGroupSnapshotAcceptedLayoutInput): void {
    const { snapshot, overlayId, manager } = input;
    const acceptedIdentity = snapshot.group.acceptedLayoutIdentity ?? undefined;
    if (
        isGroupSessionDraining(snapshot, input.localSessionId) &&
        !isPlannedOverlayIdentity(overlayId, acceptedIdentity, manager)
    ) {
        return;
    }
    overlaysRepository.reconcileAcceptedOverlayIdentity({
        overlayId,
        roomRef: snapshot.group,
        acceptedIdentity,
        manager
    });
}

function isPlannedOverlayIdentity(
    overlayId: string,
    identity: GroupLayoutIdentity | undefined,
    manager: RepositoryManager | undefined
): boolean {
    const planned = overlaysRepository.findPlannedOverlayById(overlayId, manager);
    return planned !== undefined && identity !== undefined && isOverlayIdentity(planned, identity);
}

export async function acceptGroupSnapshotRemoval(
    snapshot: GroupSnapshot,
    webRtcGroupManager: Pick<WebRtcGroupManager, 'delete'>
): Promise<void> {
    clearGroupOverlayRoles(snapshot);
    await webRtcGroupManager.delete(snapshot.group);
    await waitForGroupOverlayRolesIdle();
}

function clearGroupOverlayRoles(snapshot: GroupSnapshot): void {
    overlaysRepository.removePlannedOverlayByGroupRef(snapshot.group);
    overlaysRepository.removeAcceptedOverlayByGroupRef(snapshot.group);
}

async function waitForGroupOverlayRolesIdle(): Promise<void> {
    await Promise.all([
        overlaysRepository.waitForPlannedOverlayChangesIdle(),
        overlaysRepository.waitForAcceptedOverlayChangesIdle()
    ]);
}
