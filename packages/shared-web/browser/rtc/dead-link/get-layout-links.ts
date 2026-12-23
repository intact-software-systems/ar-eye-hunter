import { resolveDialLayoutRoles } from '@shared/api/group-lifecycle/resolve-dial-layout-roles.ts';
import { isRoomLayoutOverlay } from '@shared/repository/is-accepted-room-layout-overlay.ts';
import type { WebRtcGroupPeerLedger } from '@shared/services/group-dial/web-rtc-group-peer-ledger.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import type { WebRtcGroupService } from '@shared/services/web-rtc-group-service.ts';
import { readOverlayForGroup } from '@shared/services/webrtc-group-overlay-reading.ts';

import type { LayoutLink } from './compute-dead-link-watch.ts';

export interface LayoutLinkSources {
    readonly ledger: Pick<WebRtcGroupPeerLedger, 'groups' | 'acceptedOverlayCache' | 'localSessionId'>;
    readonly connections: Pick<WebRtcConnectionService, 'readPeer'>;
}

/** The links this page should hold now: to each neighbour in the room that a layout it dials names. */
export function getLayoutLinks(sources: LayoutLinkSources): readonly LayoutLink[] {
    return sources.ledger.groups().flatMap((group) => getRoomLayoutLinks(group, sources));
}

function getRoomLayoutLinks(
    group: WebRtcGroupService,
    { ledger, connections }: LayoutLinkSources
): readonly LayoutLink[] {
    const { groupRef } = group;
    const room = group.readGroup()?.group;
    const layout = readOverlayForGroup(ledger.acceptedOverlayCache, groupRef);
    if (
        room === undefined || room.memberPolicy.transports === 'ws-only' || !isRoomLayoutOverlay(layout, groupRef) ||
        !['accepted', 'accepted-and-planned'].includes(resolveDialLayoutRoles(room.lifecycleState))
    ) {
        return [];
    }
    const presentPeerIds = new Set(group.targetPeerIds());
    return layout.nextHopSessionIds
        .filter((peerId) => peerId !== ledger.localSessionId && presentPeerIds.has(peerId))
        .map((peerId) => ({
            groupRef,
            peerId,
            laneOpen: connections.readPeer(peerId)?.channel.isOpen() ?? false
        }));
}
