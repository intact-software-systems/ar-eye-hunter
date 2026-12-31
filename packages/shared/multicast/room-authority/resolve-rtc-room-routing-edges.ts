import {
    mergeALNextHops,
    type ALOverlayLayout
} from '../../al-contracts/owned-children/resolve-al-owned-child-peer-ids.ts';
import type { OverlayInfo } from '../../api/api-config.ts';
import type { GroupRef } from '../../api/group-types.ts';
import {
    isPlannedLayoutAheadOfAccepted,
    isRoomLayoutOverlay
} from '../../repository/is-accepted-room-layout-overlay.ts';
import {
    isLayoutTransitionInsideWindow,
    isLayoutTransitionReplacedBy,
    isReplacedLayoutServed,
    type OverlayLayoutTransition
} from '../../repository/overlay-layout-transition.ts';
import { toOverlayLayoutIdentity } from '../../repository/to-overlay-layout-identity.ts';

export interface RtcRoomLayoutChanges {
    /** Every layout this session replaced for the room that is still recorded, newest first; empty when none. */
    readonly transitions: readonly OverlayLayoutTransition[];
    readonly replacedLayoutOverlapMs: number;
    /** The layout this session holds planned for the room, which the server has not promoted here yet; else `null`. */
    readonly planned: OverlayInfo | null;
}

export interface ResolveRtcRoomRoutingEdgesInput {
    readonly roomRef: GroupRef;
    readonly accepted: OverlayInfo;
    readonly layoutChanges: RtcRoomLayoutChanges;
    readonly authorizedPeerIds: readonly string[];
    readonly nowMs: number;
}

export interface RtcRoomRoutingEdges {
    readonly acceptedNeighborPeerIds: readonly string[];
    /**
     * The replaced layouts' edges a sender or relay may still forward over, as one layout: each for the first half of
     * its own overlap, rounded down to a whole millisecond, and longer while a page needs it (D1439); else `null`.
     */
    readonly previous: ALOverlayLayout | null;
    /**
     * The accepted layout's next hops, and the authorized neighbours of every replaced layout in the chain that ends at
     * the accepted layout, each for its own whole overlap.
     */
    readonly admittedEdgePeerIds: readonly string[];
    /**
     * The authorized neighbours, not admitted, of a planned layout that dominates the accepted one: a receiver awaits
     * its own promotion of that layout before it judges their copies. A planned layout the accepted one has passed
     * names nobody. Nothing is delivered, forwarded or sent on the strength of this set.
     */
    readonly awaitedEdgePeerIds: readonly string[];
}

interface RtcReplacedLayoutEdges {
    readonly previous: ALOverlayLayout | null;
    readonly admittedPeerIds: readonly string[];
}

export function resolveRtcRoomRoutingEdges(input: ResolveRtcRoomRoutingEdgesInput): RtcRoomRoutingEdges {
    const authorizedPeerIdSet = new Set(input.authorizedPeerIds);
    const acceptedNeighborPeerIds = isRoomLayoutOverlay(input.accepted, input.roomRef)
        ? toAuthorizedNeighborPeerIds(input.accepted, authorizedPeerIdSet)
        : [];
    const replaced = resolveReplacedLayoutEdges(input, authorizedPeerIdSet);
    const admittedEdgePeerIds = [...new Set([...input.accepted.nextHopSessionIds, ...replaced.admittedPeerIds])];
    const awaitedEdgePeerIds = resolvePlannedLayoutNeighbors(input, authorizedPeerIdSet)
        .filter((peerId) => !admittedEdgePeerIds.includes(peerId));
    return { acceptedNeighborPeerIds, previous: replaced.previous, admittedEdgePeerIds, awaitedEdgePeerIds };
}

function resolvePlannedLayoutNeighbors(
    input: ResolveRtcRoomRoutingEdgesInput,
    authorizedPeerIdSet: ReadonlySet<string>
): readonly string[] {
    const planned = input.layoutChanges.planned ?? undefined;
    return isRoomLayoutOverlay(planned, input.roomRef) && isPlannedLayoutAheadOfAccepted(planned, input.accepted)
        ? toAuthorizedNeighborPeerIds(planned, authorizedPeerIdSet)
        : [];
}

/**
 * A receiver admits the authorized neighbours of every replaced layout in the chain that ends at the accepted layout
 * whose own overlap is open; a sender or relay forwards over each for the first half of it, as a page can have missed
 * the changes since. A page that needs a route of the chain prolongs both for it, admission for the second half longer.
 */
function resolveReplacedLayoutEdges(
    input: ResolveRtcRoomRoutingEdgesInput,
    authorizedPeerIdSet: ReadonlySet<string>
): RtcReplacedLayoutEdges {
    const chain = resolveReplacingTransitionChain(input.roomRef, input.accepted, input.layoutChanges.transitions);
    const overlapMs = input.layoutChanges.replacedLayoutOverlapMs;
    const served = selectServedTransitions(chain, input.layoutChanges, input.nowMs);
    const admittedPeerIds = chain
        .filter((transition) => isReplacedLayoutAdmitted(transition, input.nowMs, overlapMs))
        .flatMap((transition) => toAuthorizedNeighborPeerIds(transition.replaced, authorizedPeerIdSet));
    return {
        previous: served.length === 0
            ? null
            : served.map(({ replaced }) => toALOverlayLayout(replaced, authorizedPeerIdSet)).reduce(
                mergeALOverlayLayouts
            ),
        admittedPeerIds
    };
}

/** The authorized neighbours of the replaced layouts a session still serves, without the edges of the whole room. */
export function resolveServedReplacedNeighborPeerIds(input: ResolveRtcRoomRoutingEdgesInput): readonly string[] {
    const authorizedPeerIdSet = new Set(input.authorizedPeerIds);
    const chain = resolveReplacingTransitionChain(input.roomRef, input.accepted, input.layoutChanges.transitions);
    const neighborPeerIds = selectServedTransitions(chain, input.layoutChanges, input.nowMs)
        .flatMap(({ replaced }) => toAuthorizedNeighborPeerIds(replaced, authorizedPeerIdSet));
    return [...new Set(neighborPeerIds)];
}

function selectServedTransitions(
    chain: readonly OverlayLayoutTransition[],
    { replacedLayoutOverlapMs }: RtcRoomLayoutChanges,
    nowMs: number
): readonly OverlayLayoutTransition[] {
    const forwardingMs = computeReplacedLayoutForwardingMs(replacedLayoutOverlapMs);
    return chain.filter((transition) => isReplacedLayoutServed(transition, nowMs, forwardingMs));
}

/** Whether a session still takes copies over the replaced layout: for the overlap, and that second half after its last need. */
export function isReplacedLayoutAdmitted(
    transition: OverlayLayoutTransition,
    nowMs: number,
    overlapMs: number
): boolean {
    const forwardingMs = computeReplacedLayoutForwardingMs(overlapMs);
    return isLayoutTransitionInsideWindow(transition, nowMs, overlapMs) ||
        isReplacedLayoutServed(transition, nowMs - (overlapMs - forwardingMs), forwardingMs);
}

/**
 * A sender or relay forwards over a replaced layout for the first half of the overlap its receiver admits, so the
 * second half absorbs the difference between the instants at which two browsers applied the same promotion.
 */
export function computeReplacedLayoutForwardingMs(replacedLayoutOverlapMs: number): number {
    return Math.floor(replacedLayoutOverlapMs / 2);
}

/**
 * The recorded transitions that lead, unbroken, to the accepted layout: the newest one's replacer is the accepted
 * layout, and each older one's replacer is the layout the next newer one replaced. A break, or a replaced layout that
 * is not a live server layout of this room, ends the chain there.
 */
export function resolveReplacingTransitionChain(
    roomRef: GroupRef,
    accepted: OverlayInfo,
    transitions: readonly OverlayLayoutTransition[]
): readonly OverlayLayoutTransition[] {
    if (!isRoomLayoutOverlay(accepted, roomRef)) {
        return [];
    }
    const chain: OverlayLayoutTransition[] = [];
    let replacer: OverlayInfo = accepted;
    for (const transition of transitions) {
        if (!isLayoutTransitionReplacedBy(transition, roomRef, toOverlayLayoutIdentity(replacer))) {
            break;
        }
        chain.push(transition);
        replacer = transition.replaced;
    }
    return chain;
}

function toALOverlayLayout(layout: OverlayInfo, authorizedPeerIdSet: ReadonlySet<string>): ALOverlayLayout {
    return {
        neighborPeerIds: toAuthorizedNeighborPeerIds(layout, authorizedPeerIdSet),
        nextHopsBySessionId: layout.nextHopsBySessionId
    };
}

/** A walk over both layouts' edges finds every page one of them reaches; without one's adjacency nothing is known. */
function mergeALOverlayLayouts(left: ALOverlayLayout, right: ALOverlayLayout): ALOverlayLayout {
    return {
        neighborPeerIds: [...new Set([...left.neighborPeerIds, ...right.neighborPeerIds])],
        nextHopsBySessionId: left.nextHopsBySessionId && right.nextHopsBySessionId &&
            mergeALNextHops(left.nextHopsBySessionId, right.nextHopsBySessionId)
    };
}

function toAuthorizedNeighborPeerIds(layout: OverlayInfo, authorizedPeerIdSet: ReadonlySet<string>): readonly string[] {
    return layout.nextHopSessionIds.filter((peerId) => authorizedPeerIdSet.has(peerId));
}
