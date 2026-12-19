import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import type { ALMessagePlanningContext } from '../../al-contracts/al-policy.ts';
import {
    toALOverlayAdjacency,
    toALSubtreePeerIds,
    type ALOverlayAdjacency
} from '../../al-contracts/resolve-al-owned-child-peer-ids.ts';

export interface ToRtcServedRecipientPeerIdsInput {
    readonly msg: ALMessage;
    readonly selfPeerId: string;
    /** The first hop of each copy, in the order of the copies. */
    readonly nextHopPeerIds: readonly string[];
    readonly layouts: Pick<ALMessagePlanningContext, 'overlayNextHopsBySessionId' | 'previousOverlayLayout'>;
}

export interface ToRtcCopyReachInput {
    readonly msg: ALMessage;
    readonly selfPeerId: string;
    readonly nextHopPeerId: string;
    readonly layouts: ToRtcServedRecipientPeerIdsInput['layouts'];
}

/** What one first-hop copy reaches over each layout in force. */
export interface RtcCopyReach {
    /**
     * The peers the hop carries the copy on to: those its subtree, rooted away from this peer, holds in a layout in force
     * that does not link them to this peer, so only the hop's branch reaches them there. Undefined when a layout in force
     * has no adjacency.
     */
    readonly carriedPeerIds: ReadonlySet<string> | undefined;
    /** The frozen recipients the hop's subtree holds over each layout in force; absent without a frozen audience. */
    readonly servedRecipientPeerIds: readonly string[] | undefined;
}

/**
 * The recipients each first-hop copy of a frozen multicast serves: those the hop's subtree holds, rooted away from this
 * peer, over each layout in force, since a relay routes the copy over the layout it replaced too while that one is in
 * force. A layout without an adjacency makes the copy serve all of them. Absent without a frozen audience.
 */
export function toRtcServedRecipientPeerIds(
    input: ToRtcServedRecipientPeerIdsInput
): readonly (readonly string[])[] | undefined {
    if (resolveALFrozenMulticastAudience(input.msg.targets) === undefined) {
        return undefined;
    }
    return input.nextHopPeerIds.map((nextHopPeerId) =>
        toRtcCopyReach({ ...input, nextHopPeerId }).servedRecipientPeerIds ?? []
    );
}

/**
 * What one first-hop copy reaches over each layout in force: the recipients its subtree holds, so a recipient no layout
 * in force places below the hop is served by no copy (F1), and the peers only the hop's branch carries it on to. A
 * layout without an adjacency cannot prove that the subtree holds none of the recipients: the copy serves all of them.
 */
export function toRtcCopyReach(input: ToRtcCopyReachInput): RtcCopyReach {
    const { overlayNextHopsBySessionId, previousOverlayLayout } = input.layouts;
    const adjacencies = [
        toALOverlayAdjacency(input.selfPeerId, overlayNextHopsBySessionId),
        ...(previousOverlayLayout === undefined
            ? []
            : [toALOverlayAdjacency(input.selfPeerId, previousOverlayLayout.nextHopsBySessionId)])
    ];
    const recipientPeerIds = resolveALFrozenMulticastAudience(input.msg.targets)?.recipientPeerIds;
    const known = adjacencies.filter((adjacency): adjacency is ALOverlayAdjacency => adjacency !== undefined);
    if (known.length < adjacencies.length) {
        return { carriedPeerIds: undefined, servedRecipientPeerIds: recipientPeerIds };
    }
    const subtrees = known.map((adjacency) => toLayoutSubtree(input.nextHopPeerId, adjacency));
    const subtreePeerIds = new Set(subtrees.flatMap((subtree) => subtree.subtreePeerIds));
    return {
        carriedPeerIds: new Set(subtrees.flatMap((subtree) => subtree.carriedPeerIds)),
        servedRecipientPeerIds: recipientPeerIds?.filter((peerId) => subtreePeerIds.has(peerId))
    };
}

/** A hop's subtree in one layout, and the part of it the layout does not link to this peer. */
interface LayoutSubtree {
    readonly subtreePeerIds: readonly string[];
    readonly carriedPeerIds: readonly string[];
}

function toLayoutSubtree(childPeerId: string, adjacency: ALOverlayAdjacency): LayoutSubtree {
    const linkedPeerIds = new Set(adjacency.nextHopsBySessionId[adjacency.selfPeerId] ?? []);
    const subtreePeerIds = [...toALSubtreePeerIds(childPeerId, adjacency)];
    return { subtreePeerIds, carriedPeerIds: subtreePeerIds.filter((peerId) => !linkedPeerIds.has(peerId)) };
}
