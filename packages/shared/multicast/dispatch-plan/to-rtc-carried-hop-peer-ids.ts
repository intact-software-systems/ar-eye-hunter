import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import { toALSubtreePeerIds, type ALOverlayAdjacency } from '../../al-contracts/resolve-al-owned-child-peer-ids.ts';
import { toRtcLayoutInForceAdjacencies, type RtcLayoutsInForce } from './to-rtc-served-recipient-peer-ids.ts';

export interface ToRtcCarriedHopPeerIdsInput {
    readonly msg: ALMessage;
    readonly selfPeerId: string;
    /** The hop the copy is sent to. */
    readonly nextHopPeerId: string;
    /** The other hops of the copy's dispatch that get no copy and the copy may leave unvisited. */
    readonly unsentHopPeerIds: readonly string[];
    readonly layouts: RtcLayoutsInForce;
}

/** One layout's branch below the copy's hop. */
interface LayoutBranch {
    readonly adjacency: ALOverlayAdjacency;
    readonly nextHopPeerId: string;
    readonly branchPeerIds: ReadonlySet<string>;
    readonly recipientPeerIds: ReadonlySet<string>;
}

/**
 * The unsent hops a copy of a frozen multicast to `nextHopPeerId` carries on toward a frozen recipient (D1118): in a
 * layout in force that does not link the hop to this peer, it sits in the copy's branch and is a frozen recipient or the
 * way there to one, so a relay's copy never routes outside the audience through it. Undefined without a frozen
 * audience, or when a layout in force has no adjacency: nothing then proves what the copy carries.
 */
export function toRtcCarriedHopPeerIds(input: ToRtcCarriedHopPeerIdsInput): ReadonlySet<string> | undefined {
    const recipientPeerIds = resolveALFrozenMulticastAudience(input.msg.targets)?.recipientPeerIds;
    const adjacencies = toRtcLayoutInForceAdjacencies(input.selfPeerId, input.layouts);
    if (recipientPeerIds === undefined || adjacencies === undefined) {
        return undefined;
    }
    const recipients = new Set(recipientPeerIds);
    const branches = adjacencies.map((adjacency): LayoutBranch => ({
        adjacency,
        nextHopPeerId: input.nextHopPeerId,
        branchPeerIds: toALSubtreePeerIds(input.nextHopPeerId, adjacency),
        recipientPeerIds: recipients
    }));
    return new Set(
        input.unsentHopPeerIds.filter((hopPeerId) => branches.some((branch) => isCarriedInBranch(branch, hopPeerId)))
    );
}

function isCarriedInBranch(branch: LayoutBranch, hopPeerId: string): boolean {
    const { adjacency } = branch;
    const isLinked = adjacency.nextHopsBySessionId[adjacency.selfPeerId]?.includes(hopPeerId) === true;
    return !isLinked && branch.branchPeerIds.has(hopPeerId) &&
        (branch.recipientPeerIds.has(hopPeerId) || hasRecipientBeyond(branch, hopPeerId));
}

/** Whether the branch holds a frozen recipient it reaches only through `hopPeerId`. */
function hasRecipientBeyond(branch: LayoutBranch, hopPeerId: string): boolean {
    const { adjacency } = branch;
    const shortOfHop = toALSubtreePeerIds(branch.nextHopPeerId, {
        selfPeerId: adjacency.selfPeerId,
        nextHopsBySessionId: { ...adjacency.nextHopsBySessionId, [hopPeerId]: [] }
    });
    return [...branch.branchPeerIds].some((peerId) => branch.recipientPeerIds.has(peerId) && !shortOfHop.has(peerId));
}
