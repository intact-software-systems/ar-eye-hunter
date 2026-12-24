import type { GroupPresenceSession } from '@shared/api/group-types.ts';
import type { WebRtcGroupPeerLedger } from '@shared/services/group-dial/web-rtc-group-peer-ledger.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import type { WebRtcGroupService } from '@shared/services/web-rtc-group-service.ts';

import type { LayoutLink } from './compute-dead-link-watch.ts';

export interface LayoutLinkSources {
    readonly ledger: Pick<
        WebRtcGroupPeerLedger,
        'groups' | 'localSessionId' | 'readAcceptedLayoutPeerIds' | 'getWaitingDialPeerIds'
    >;
    readonly connections: Pick<WebRtcConnectionService, 'readPeer'>;
}

/**
 * The links this page should hold now: to each neighbour in the room that an accepted layout names. A neighbour that
 * the page itself has not dialled yet, for lack of a connection or a setup slot, is none: its lane cannot be open.
 */
export function getLayoutLinks(sources: LayoutLinkSources): readonly LayoutLink[] {
    return sources.ledger.groups().flatMap((group) => getRoomLayoutLinks(group, sources));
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
        .filter((peerId) => stays.has(peerId) && !waitingPeerIds.has(peerId))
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
