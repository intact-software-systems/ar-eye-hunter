import type { OverlayId } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { isGroupActive, isSessionInGroup } from '@shared/api/group-client-views.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { defaultRepositoryManager } from '@shared/cache/defaultRepositoryManager.ts';
import type { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import { createAndSetBootstrapOverlays, type BootstrapOverlayPolicy } from '@shared/repository/overlay-bootstrap.ts';
import * as overlaysRepository from '@shared/repository/overlays-repository.ts';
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
        overlayId: toScopedOverlayId(snapshot.group),
        repositories: defaultRepositoryManager
    });
    createAndSetBootstrapOverlays([snapshot], bootstrapOverlayPolicy);
    await webRtcGroupManager.acceptGroupUpdate(snapshot);
    await waitForGroupOverlayRolesIdle();
}

export interface ReconcileGroupSnapshotAcceptedLayoutInput {
    readonly snapshot: GroupSnapshot;
    readonly overlayId: OverlayId;
    /** The repositories that hold the session's planned and accepted layouts: the page's own, one per session. */
    readonly repositories: RepositoryManager;
}

/** Reconciles the layout a session holds accepted with the one its room snapshot names. */
export function reconcileGroupSnapshotAcceptedLayout(
    { snapshot, overlayId, repositories }: ReconcileGroupSnapshotAcceptedLayoutInput
): void {
    overlaysRepository.reconcileAcceptedOverlayIdentity({
        overlayId,
        roomRef: snapshot.group,
        acceptedIdentity: snapshot.group.acceptedLayoutIdentity ?? undefined,
        manager: repositories
    });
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
