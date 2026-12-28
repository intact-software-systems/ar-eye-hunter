import { toWebRtcGroupKey } from '@shared/api/api-type-utils.ts';
import { toRoomStays } from '@shared/api/group-presence/to-room-stays.ts';
import { isHeldUntilNamedLayoutArrives } from '@shared/repository/is-accepted-room-layout-overlay.ts';
import type { WebRtcGroupPeerLedger } from '@shared/services/group-dial/web-rtc-group-peer-ledger.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import type { WebRtcGroupService } from '@shared/services/web-rtc-group-service.ts';
import { readOverlayForGroup } from '@shared/services/webrtc-group-overlay-reading.ts';

import type { LayoutLink, LayoutLinks } from './compute-dead-link-watch.ts';

export interface LayoutLinkSources {
    readonly ledger: Pick<
        WebRtcGroupPeerLedger,
        | 'acceptedOverlayCache'
        | 'groups'
        | 'isPeerDialAllowedByAnyGroup'
        | 'localSessionId'
        | 'readAcceptedLayoutPeerIds'
        | 'getWaitingDialPeerIds'
    >;
    readonly connections: Pick<WebRtcConnectionService, 'readPeer'>;
}

/**
 * The links this page should hold now: to each neighbour in the room that an accepted layout names. A neighbour that
 * the page itself has not dialled yet, for lack of a connection or a setup slot, is none: its lane cannot be open. Nor
 * is one that no room allows this page to dial.
 */
export function getLayoutLinks(sources: LayoutLinkSources): LayoutLinks {
    const { ledger } = sources;
    const groups = ledger.groups();
    return {
        links: groups.flatMap((group) => getRoomLayoutLinks(group, sources)),
        groupKeysWithoutLayout: new Set(
            groups.filter((group) => !isLayoutInForce(group, ledger)).map((group) => toWebRtcGroupKey(group.groupRef))
        )
    };
}

/** A layout the page only holds until the one its room names arrives is dropped by its neighbours already. */
function isLayoutInForce(group: WebRtcGroupService, ledger: LayoutLinkSources['ledger']): boolean {
    const overlay = readOverlayForGroup(ledger.acceptedOverlayCache, group.groupRef);
    const room = group.readGroup();
    return overlay !== undefined && (room === undefined || !isHeldUntilNamedLayoutArrives(overlay, room.group));
}

function getRoomLayoutLinks(
    group: WebRtcGroupService,
    { ledger, connections }: LayoutLinkSources
): readonly LayoutLink[] {
    const snapshot = group.readGroup();
    const stays = toRoomStays(snapshot?.activeSessions ?? []);
    const ownStay = stays.get(ledger.localSessionId);
    if (
        ownStay === undefined || !isLayoutInForce(group, ledger) ||
        snapshot?.group.memberPolicy.transports === 'ws-only'
    ) {
        return [];
    }
    const waitingPeerIds = ledger.getWaitingDialPeerIds();
    return ledger.readAcceptedLayoutPeerIds(group)
        .filter((peerId) =>
            stays.has(peerId) && ledger.isPeerDialAllowedByAnyGroup(peerId) && !waitingPeerIds.has(peerId)
        )
        .map((peerId) => ({
            groupRef: group.groupRef,
            peerId,
            stays: `${ownStay} ${stays.get(peerId)}`,
            lane: getLane(connections.readPeer(peerId))
        }));
}

function getLane(peer: WebRtcConnectionService.Peer | undefined): LayoutLink['lane'] {
    if (peer?.channel.isOpen()) {
        return 'open';
    }
    return peer?.channel.hasFallenBack() ? 'fallen-back' : 'not-open';
}
