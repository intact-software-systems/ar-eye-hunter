import { toWebRtcGroupKey } from '@shared/api/api-type-utils.ts';
import type { GroupPresenceSession } from '@shared/api/group-types.ts';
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
            groups.map((group) => group.groupRef)
                .filter((groupRef) => readOverlayForGroup(ledger.acceptedOverlayCache, groupRef) === undefined)
                .map(toWebRtcGroupKey)
        )
    };
}

function getRoomLayoutLinks(
    group: WebRtcGroupService,
    { ledger, connections }: LayoutLinkSources
): readonly LayoutLink[] {
    const snapshot = group.readGroup();
    const stays = new Map(snapshot?.activeSessions.map((session) => [session.sessionId, toStay(session)]));
    const ownStay = stays.get(ledger.localSessionId);
    if (ownStay === undefined || snapshot?.group.memberPolicy.transports === 'ws-only') {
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

/** One stay of a session in the room, as the server tells it from the next under the same session id. */
function toStay({ generationId, generationVersion }: GroupPresenceSession): string {
    return `${generationId}/${generationVersion}`;
}
