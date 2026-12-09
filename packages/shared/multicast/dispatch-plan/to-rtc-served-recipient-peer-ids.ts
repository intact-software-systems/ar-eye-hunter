import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import type { ALMessagePlanningContext } from '../../al-contracts/al-policy.ts';
import {
    findALSubtreePeer,
    toALOverlayAdjacency,
    type ALOverlayAdjacency
} from '../../al-contracts/resolve-al-owned-child-peer-ids.ts';

export interface ToRtcServedRecipientPeerIdsInput {
    readonly msg: ALMessage;
    readonly selfPeerId: string;
    /** The first hop of each copy, in the order of the copies. */
    readonly nextHopPeerIds: readonly string[];
    readonly layouts: Pick<ALMessagePlanningContext, 'overlayNextHopsBySessionId' | 'previousOverlayLayout'>;
}

/**
 * The recipients each first-hop copy of a frozen multicast serves: those the hop's subtree holds, rooted away from this
 * peer, over each layout in force, since a relay routes the copy over the layout it replaced too while that one is in
 * force. A layout that cannot place every recipient makes the copy serve all of them. Absent without a frozen audience.
 */
export function toRtcServedRecipientPeerIds(
    input: ToRtcServedRecipientPeerIdsInput
): readonly (readonly string[])[] | undefined {
    const recipientPeerIds = resolveALFrozenMulticastAudience(input.msg.targets)?.recipientPeerIds;
    if (recipientPeerIds === undefined) {
        return undefined;
    }
    const { overlayNextHopsBySessionId, previousOverlayLayout } = input.layouts;
    const adjacencies = [
        toALOverlayAdjacency(input.selfPeerId, overlayNextHopsBySessionId),
        ...(previousOverlayLayout === undefined
            ? []
            : [toALOverlayAdjacency(input.selfPeerId, previousOverlayLayout.nextHopsBySessionId)])
    ];
    return input.nextHopPeerIds.map((nextHopPeerId) => {
        const served = new Set(
            adjacencies.flatMap((adjacency) =>
                resolveALRecipientPeerIdsBelowChild(nextHopPeerId, adjacency, recipientPeerIds)
            )
        );
        return recipientPeerIds.filter((peerId) => served.has(peerId));
    });
}

/**
 * The recipients a copy to `childPeerId` reaches: those its subtree, rooted away from this peer over the adjacency the
 * caller passes, holds. Without an adjacency, or with a recipient the adjacency does not place, every recipient: the
 * layout cannot prove that the subtree holds none of them.
 */
function resolveALRecipientPeerIdsBelowChild(
    childPeerId: string,
    adjacency: ALOverlayAdjacency | undefined,
    recipientPeerIds: readonly string[]
): readonly string[] {
    if (
        adjacency === undefined ||
        recipientPeerIds.some((peerId) =>
            peerId !== adjacency.selfPeerId && !Object.hasOwn(adjacency.nextHopsBySessionId, peerId)
        )
    ) {
        return recipientPeerIds;
    }
    const subtree = new Set<string>();
    findALSubtreePeer(childPeerId, adjacency, (peerId) => {
        subtree.add(peerId);
        return false;
    });
    return recipientPeerIds.filter((peerId) => subtree.has(peerId));
}
