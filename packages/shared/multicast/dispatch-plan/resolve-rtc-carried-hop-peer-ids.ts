import {
    toALSubtreePeerIds,
    type ALOverlayAdjacency
} from '../../al-contracts/owned-children/resolve-al-owned-child-peer-ids.ts';
import { toRtcLayoutInForceAdjacencies, type RtcLayoutsInForce } from './to-rtc-served-recipient-peer-ids.ts';

export interface ResolveRtcCarriedHopPeerIdsInput {
    readonly selfPeerId: string;
    /** The hop the copy is sent to. */
    readonly nextHopPeerId: string;
    /** The other hops of the copy's dispatch that get no copy and the copy may leave unvisited. */
    readonly unsentHopPeerIds: readonly string[];
    /** The recipients the copy is sent toward: the frozen audience, or the part of it a retry still misses. */
    readonly recipientPeerIds: readonly string[];
    readonly layouts: RtcLayoutsInForce;
}

/** What the copy to one hop is sent toward. */
interface CarriedCopy {
    readonly selfPeerId: string;
    readonly nextHopPeerId: string;
    readonly recipientPeerIds: ReadonlySet<string>;
}

/**
 * The unsent hops a copy of a frozen multicast to `nextHopPeerId` carries on toward its recipients (D1118, D1126): in a
 * layout in force that does not link the hop to this peer, the hop sits in the copy's branch and a walk from it that
 * passes neither this peer nor the copy's hop reaches a recipient, the hop itself included. So a relay's copy never
 * routes outside the audience through the hop, and of two paths to one recipient both are carried. Undefined when a
 * layout in force has no adjacency: nothing then proves what the copy carries.
 */
export function resolveRtcCarriedHopPeerIds(input: ResolveRtcCarriedHopPeerIdsInput): ReadonlySet<string> | undefined {
    if (input.unsentHopPeerIds.length === 0) {
        return new Set();
    }
    const adjacencies = toRtcLayoutInForceAdjacencies(input.selfPeerId, input.layouts);
    if (adjacencies === undefined) {
        return undefined;
    }
    const copy: CarriedCopy = {
        selfPeerId: input.selfPeerId,
        nextHopPeerId: input.nextHopPeerId,
        recipientPeerIds: new Set(input.recipientPeerIds)
    };
    const carried = new Set<string>();
    for (const adjacency of adjacencies) {
        const unlinked = input.unsentHopPeerIds.filter((hopPeerId) =>
            !carried.has(hopPeerId) && adjacency.nextHopsBySessionId[copy.selfPeerId]?.includes(hopPeerId) !== true
        );
        // The branch is walked only for a layout in which some hop is not yet carried and not linked to this peer.
        const branchPeerIds = unlinked.length === 0 ? undefined : toALSubtreePeerIds(copy.nextHopPeerId, adjacency);
        for (const hopPeerId of unlinked) {
            if (branchPeerIds?.has(hopPeerId) === true && leadsToRecipient(copy, adjacency, hopPeerId)) {
                carried.add(hopPeerId);
            }
        }
    }
    return new Set(input.unsentHopPeerIds.filter((hopPeerId) => carried.has(hopPeerId)));
}

/** Whether a walk from `hopPeerId` that passes neither this peer nor the copy's hop reaches a recipient. */
function leadsToRecipient(copy: CarriedCopy, adjacency: ALOverlayAdjacency, hopPeerId: string): boolean {
    const reached = toALSubtreePeerIds(hopPeerId, {
        selfPeerId: copy.nextHopPeerId,
        nextHopsBySessionId: { ...adjacency.nextHopsBySessionId, [copy.selfPeerId]: [] }
    });
    return [...reached].some((peerId) => peerId !== copy.selfPeerId && copy.recipientPeerIds.has(peerId));
}
