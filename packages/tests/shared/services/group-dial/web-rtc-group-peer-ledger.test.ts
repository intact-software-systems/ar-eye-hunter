import { describe, expect, it } from 'vitest';

import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { WebRtcGroupPeerLedger } from '@shared/services/group-dial/web-rtc-group-peer-ledger.ts';
import { createGroupSnapshot, createOverlayInfo } from '../../web-rtc-group-manager-test-fixture.ts';

const CONNECTION_SCOPE = { applicationId: 'app-1', workspaceId: 'workspace-1' };

describe('WebRtcGroupPeerLedger', () => {
    it('retains an undesired known peer with a negative overlay transition grace as if the grace were 0', () => {
        const ledger = new WebRtcGroupPeerLedger({
            localSessionId: 'session-local',
            connectionScope: CONNECTION_SCOPE,
            repositories: {
                groupCache: new LatestRepository<string, GroupSnapshot>()
            },
            maxPeerConnections: 10,
            overlayTransitionGraceMs: -5_000,
            nowEpochMs: () => 1_000
        });

        ledger.retainedPeers.retainUndesiredKnownPeers(new Set(), new Set(['session-a']));

        expect(ledger.retainedPeers.getRetainedPeerConnections().get('session-a')?.expiresAtEpochMs).toBe(1_000);
    });

    it.each([
        { differs: 'workspace', foreign: { applicationId: 'app-1', workspaceId: 'workspace-2', groupId: 'foreign' } },
        { differs: 'application', foreign: { applicationId: 'app-2', workspaceId: 'workspace-1', groupId: 'foreign' } }
    ])('neither names a room of another $differs nor dials a peer for it', async ({ foreign }) => {
        const own = { ...CONNECTION_SCOPE, groupId: 'own' };
        const ledger = await createLedgerOfRoomsWithPeer([foreign, own]);

        expect(ledger.resolveSignalRoomOfPeer('peer')).toEqual(own);

        ledger.deleteGroup(own, {}, NO_CONNECTED_PEERS);

        expect(ledger.resolveSignalRoomOfPeer('peer')).toBeUndefined();
        expect(ledger.isPeerDialAllowedByAnyGroup('peer')).toBe(false);
        expect(ledger.ownerGroupsOfPeer('peer')).toEqual(['foreign']);
    });
});

const NO_CONNECTED_PEERS = { knownPeerIds: () => [], peerIdsWithNoReconnectableLanes: () => [] };

/** The ledger of a session that is in each room with `peer`, in the order given. */
async function createLedgerOfRoomsWithPeer(rooms: readonly GroupRef[]): Promise<WebRtcGroupPeerLedger> {
    const groupCache = new LatestRepository<string, GroupSnapshot>();
    const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
    const ledger = new WebRtcGroupPeerLedger({
        localSessionId: 'session-local',
        connectionScope: CONNECTION_SCOPE,
        repositories: { groupCache, acceptedOverlayCache },
        maxPeerConnections: 10,
        overlayTransitionGraceMs: 0,
        nowEpochMs: () => 1_000
    });
    for (const room of rooms) {
        const snapshot = createGroupSnapshot({ ...room, membershipVersion: 1, memberSessionIds: ['session-local', 'peer'] });
        acceptedOverlayCache.set(toScopedOverlayId(room), createOverlayInfo(snapshot, ['peer']));
        await ledger.getOrCreate(room).acceptGroupUpdate(snapshot);
    }
    return ledger;
}
