import type { OverlayId, OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { isGroupActive, isGroupSessionDraining, isSessionInGroup } from '@shared/api/group-client-views.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { defaultRepositoryManager } from '@shared/cache/defaultRepositoryManager.ts';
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
        repositories: defaultRepositoryManager
    });
    createAndSetBootstrapOverlays([snapshot], bootstrapOverlayPolicy);
    await webRtcGroupManager.acceptGroupUpdate(snapshot);
    await waitForGroupOverlayRolesIdle();
}

export interface ReconcileGroupSnapshotAcceptedLayoutInput {
    readonly snapshot: GroupSnapshot;
    readonly localSessionId: string;
    readonly overlayId: OverlayId;
    /** The repositories that hold the session's planned and accepted layouts: the page's own, one per session. */
    readonly repositories: RepositoryManager;
}

/** Reconciles the layout a session holds accepted with the one its room snapshot names. */
export function reconcileGroupSnapshotAcceptedLayout(
    { snapshot, localSessionId, overlayId, repositories }: ReconcileGroupSnapshotAcceptedLayoutInput
): void {
    const planned = overlaysRepository.findPlannedOverlayById(overlayId, repositories);
    if (isHeldLayoutKeptWhileDraining({ snapshot, localSessionId, planned })) {
        return;
    }
    overlaysRepository.reconcileAcceptedOverlayIdentity({
        overlayId,
        roomRef: snapshot.group,
        acceptedIdentity: snapshot.group.acceptedLayoutIdentity ?? undefined,
        manager: repositories
    });
}

interface IsHeldLayoutKeptWhileDrainingInput {
    readonly snapshot: GroupSnapshot;
    readonly localSessionId: string;
    /** The layout the session holds planned for the room. */
    readonly planned: OverlayInfo | undefined;
}

/**
 * Whether a session keeps the room layout it holds accepted rather than reconcile it to the one its snapshot names. A
 * session draining in that snapshot keeps it until it leaves, unless it holds the named layout planned: the layout
 * planned without it reaches only the sessions it names, so dropping the held one would leave the relay holding none
 * and stop it relaying mid-drain.
 */
function isHeldLayoutKeptWhileDraining(
    { snapshot, localSessionId, planned }: IsHeldLayoutKeptWhileDrainingInput
): boolean {
    const acceptedIdentity = snapshot.group.acceptedLayoutIdentity;
    return isGroupSessionDraining(snapshot, localSessionId) &&
        !(planned !== undefined && acceptedIdentity !== null && isOverlayIdentity(planned, acceptedIdentity));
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
