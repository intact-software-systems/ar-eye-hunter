import type { PeerId } from '../../api/api-config.ts';
import type { AnyGroupPresence } from '../../api/group-client-views.ts';
import type { PrincipalId } from '../../api/group-types.ts';

/**
 * The peers whose member a room removed or banned and has not admitted again. It outlives a room this browser drops out
 * of, so on its return only a removal made meanwhile counts as new.
 */
export class RevokedRoomPeers {
    /** A departed member's session is gone from the snapshot, so the member behind each peer is kept from before. */
    private readonly principalIdByPeerId = new Map<PeerId, PrincipalId>();
    private readonly revokedPrincipalIdsByGroupKey = new Map<string, Set<PrincipalId>>();
    private readonly newlyRevokedPrincipalIds = new Set<PrincipalId>();

    acceptGroupUpdate(groupKey: string, snapshot: AnyGroupPresence): void {
        for (const session of snapshot.activeSessions) {
            this.principalIdByPeerId.set(session.sessionId, session.principalId);
        }
        const known = this.revokedPrincipalIdsByGroupKey.get(groupKey);
        const revoked = known ?? new Set<PrincipalId>();
        this.revokedPrincipalIdsByGroupKey.set(groupKey, revoked);
        for (const { principalId, status } of snapshot.members) {
            if (status === 'active') {
                revoked.delete(principalId);
            }
            else if ((status === 'removed' || status === 'banned') && !revoked.has(principalId)) {
                revoked.add(principalId);
                if (known) {
                    this.newlyRevokedPrincipalIds.add(principalId);
                }
            }
        }
    }

    isRevokedPeer(groupKey: string, peerId: PeerId): boolean {
        const principalId = this.principalIdByPeerId.get(peerId);
        return principalId !== undefined &&
            (this.revokedPrincipalIdsByGroupKey.get(groupKey)?.has(principalId) ?? false);
    }

    getRevokedPeerIds(groupKey: string): ReadonlySet<PeerId> {
        return new Set([...this.principalIdByPeerId.keys()].filter((peerId) => this.isRevokedPeer(groupKey, peerId)));
    }

    /**
     * The known peers whose member a room removed or banned since the last call, unless the peer is present in another
     * room. A removal counts once: what ends the peer's connection later gives it the ordinary grace.
     */
    takeNewlyRevokedPeerIds(
        knownPeerIds: ReadonlySet<PeerId>,
        snapshots: readonly AnyGroupPresence[]
    ): readonly PeerId[] {
        const presentPeerIds = new Set(
            snapshots.flatMap((snapshot) => snapshot.activeSessions.map((session) => session.sessionId))
        );
        const revokedPeerIds: PeerId[] = [];
        for (const [peerId, principalId] of this.principalIdByPeerId) {
            if (presentPeerIds.has(peerId)) {
                continue;
            }
            if (!knownPeerIds.has(peerId)) {
                this.principalIdByPeerId.delete(peerId);
            }
            else if (this.newlyRevokedPrincipalIds.has(principalId)) {
                revokedPeerIds.push(peerId);
            }
        }
        this.newlyRevokedPrincipalIds.clear();
        return revokedPeerIds;
    }

    deleteGroup(groupKey: string): void {
        this.revokedPrincipalIdsByGroupKey.delete(groupKey);
    }

    clear(): void {
        this.principalIdByPeerId.clear();
        this.revokedPrincipalIdsByGroupKey.clear();
        this.newlyRevokedPrincipalIds.clear();
    }
}
