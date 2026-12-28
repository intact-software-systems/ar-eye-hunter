import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import type { ALMessagePlanningContext } from '../../al-contracts/al-policy.ts';
import {
    toALOverlayAdjacency,
    toALSubtreePeerIds,
    type ALOverlayAdjacency
} from '../../al-contracts/owned-children/resolve-al-owned-child-peer-ids.ts';

/** The layouts in force a copy is routed over: the accepted one, and the one it replaced while that is in force. */
export type RtcLayoutsInForce = Pick<ALMessagePlanningContext, 'overlayNextHopsBySessionId' | 'previousOverlayLayout'>;

export interface ToRtcServedRecipientPeerIdsInput {
    readonly msg: ALMessage;
    readonly selfPeerId: string;
    /** The first hop of each copy, in the order of the copies. */
    readonly nextHopPeerIds: readonly string[];
    readonly layouts: RtcLayoutsInForce;
}

/**
 * The recipients each first-hop copy of a frozen multicast serves: those the hop's subtree holds, rooted away from this
 * peer, over each layout in force, since a relay routes the copy over the layout it replaced too while that one is in
 * force; a recipient no layout in force places below the hop is served by no copy (F1). A layout without an adjacency
 * cannot prove that a subtree holds none of them: each copy serves all. Absent without a frozen audience.
 */
export function toRtcServedRecipientPeerIds(
    input: ToRtcServedRecipientPeerIdsInput
): readonly (readonly string[])[] | undefined {
    const recipientPeerIds = resolveALFrozenMulticastAudience(input.msg.targets)?.recipientPeerIds;
    if (recipientPeerIds === undefined) {
        return undefined;
    }
    const adjacencies = toRtcLayoutInForceAdjacencies(input.selfPeerId, input.layouts);
    if (adjacencies === undefined) {
        return input.nextHopPeerIds.map(() => recipientPeerIds);
    }
    return input.nextHopPeerIds.map((nextHopPeerId) => {
        const served = new Set(adjacencies.flatMap((adjacency) => [...toALSubtreePeerIds(nextHopPeerId, adjacency)]));
        return recipientPeerIds.filter((peerId) => served.has(peerId));
    });
}

/** The adjacency of each layout in force, seen from this peer; undefined when one of them carries none. */
export function toRtcLayoutInForceAdjacencies(
    selfPeerId: string,
    layouts: RtcLayoutsInForce
): readonly ALOverlayAdjacency[] | undefined {
    const { overlayNextHopsBySessionId, previousOverlayLayout } = layouts;
    const adjacencies = [
        toALOverlayAdjacency(selfPeerId, overlayNextHopsBySessionId),
        ...(previousOverlayLayout === undefined
            ? []
            : [toALOverlayAdjacency(selfPeerId, previousOverlayLayout.nextHopsBySessionId)])
    ];
    const known = adjacencies.filter((adjacency): adjacency is ALOverlayAdjacency => adjacency !== undefined);
    return known.length < adjacencies.length ? undefined : known;
}
