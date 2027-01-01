import type { ALMessage } from './al-contract.ts';
import { resolveALFrozenMulticastAudience } from './al-frozen-multicast-audience.ts';
import type { ALMessagePlanningContext } from './al-policy.ts';
import { isALSessionPlaced } from './audience-path/is-al-session-placed.ts';
import { resolveALAudiencePathPeerIds } from './audience-path/resolve-al-audience-path-peer-ids.ts';

/** A layout's whole adjacency, every session's next hops, seen from this peer. */
export interface ALOverlayAdjacency {
    readonly selfPeerId: string;
    readonly nextHopsBySessionId: Readonly<Record<string, readonly string[]>>;
}

export interface ALOverlayLayout {
    readonly neighborPeerIds: readonly string[];
    readonly nextHopsBySessionId: Readonly<Record<string, readonly string[]>> | undefined;
}

/**
 * A frozen multicast drops a neighbour only when no route from it to a recipient avoids this peer: over its own
 * layout, or over the union of the layouts in force when a visited path child may have been addressed over the other.
 * A recipient behind the sender in every layout in force means the layouts disagree, so every neighbour stays.
 * An unreceipted multicast to a small part of the room takes one path to each recipient instead (D1370).
 */
export function resolveALOwnedChildPeerIds(
    msg: ALMessage,
    context: ALMessagePlanningContext
): readonly string[] {
    if (!msg.targets) {
        return [];
    }
    if (msg.targets.mode === 'unicast') {
        const immediatePeerId = msg.forwarding?.nextHopPeerIds?.[0] ?? msg.targets.toPeerId;
        return immediatePeerId === context.selfPeerId || immediatePeerId === context.fromPeerId
            ? []
            : [immediatePeerId];
    }
    const isOwnable = toALOwnableNeighborPredicate(msg, context, msg.diagnostics?.visitedPeerIds ?? []);
    const layouts = toALLayoutChildCandidates(context, isOwnable);
    const recipientPeerIds = resolveALFrozenMulticastAudience(msg.targets)?.recipientPeerIds;
    if (recipientPeerIds === undefined) {
        return [...new Set(layouts.flatMap((layout) => layout.ownablePeerIds))];
    }
    if (recipientPeerIds.length === 0) {
        return [];
    }
    const pathPeerIds = resolveALAudiencePathPeerIds({
        msg,
        layouts,
        recipientPeerIds,
        fromPeerId: context.fromPeerId,
        connectedPeerIds: context.connectedPeerIds
    });
    if (pathPeerIds !== undefined) {
        return pathPeerIds;
    }
    const prunedPeerIds = layouts.map((layout) => resolveALLayoutPrunedPeerIds(layout, recipientPeerIds));
    const fallbackAdjacency = prunedPeerIds.includes(undefined) && layouts.length > 1 &&
            hasEveryRecipientAPathChildUnlessVisited(
                layouts,
                recipientPeerIds,
                toALOwnableNeighborPredicate(msg, context, [])
            )
        ? toALOverlapAdjacency(layouts.map((layout) => layout.adjacency))
        : undefined;
    const ownedPeerIds = layouts.flatMap((layout, index) =>
        prunedPeerIds[index] ??
            (fallbackAdjacency === undefined
                ? layout.ownablePeerIds
                : resolveALChildPeerIdsTowardRecipients(layout.ownablePeerIds, fallbackAdjacency, recipientPeerIds))
    );
    return [...new Set(ownedPeerIds)];
}

/** One layout in force: this peer's neighbours in it, those this copy may own, and its adjacency. */
export interface ALLayoutChildCandidates {
    readonly neighborPeerIds: readonly string[];
    readonly ownablePeerIds: readonly string[];
    readonly adjacency: ALOverlayAdjacency | undefined;
}

function toALLayoutChildCandidates(
    context: ALMessagePlanningContext,
    isOwnable: (peerId: string) => boolean
): readonly ALLayoutChildCandidates[] {
    const layouts: readonly ALOverlayLayout[] = [
        {
            neighborPeerIds: context.overlayNeighborPeerIds ?? [],
            nextHopsBySessionId: context.overlayNextHopsBySessionId
        },
        ...(context.previousOverlayLayout === undefined ? [] : [context.previousOverlayLayout])
    ];
    return layouts.map((layout) => ({
        neighborPeerIds: layout.neighborPeerIds,
        ownablePeerIds: layout.neighborPeerIds.filter(isOwnable),
        adjacency: toALOverlayAdjacency(context.selfPeerId, layout.nextHopsBySessionId)
    }));
}

function toALOwnableNeighborPredicate(
    msg: ALMessage,
    context: ALMessagePlanningContext,
    visitedPeerIds: readonly string[]
): (peerId: string) => boolean {
    const excludedPeerIds = new Set([
        context.selfPeerId,
        ...(context.fromPeerId === undefined ? [] : [context.fromPeerId]),
        ...visitedPeerIds,
        ...(msg.targets?.mode === 'broadcast' ? msg.targets.exceptPeerIds ?? [] : [])
    ]);
    const groupMemberPeerIds = new Set(context.groupMemberPeerIds ?? []);
    const listedPeerIds = msg.targets?.mode === 'broadcast' ? msg.targets.recipientPeerIds : undefined;
    const hintedNextHops = new Set(msg.forwarding?.nextHopPeerIds ?? []);
    return (peerId) =>
        !excludedPeerIds.has(peerId) &&
        (groupMemberPeerIds.size === 0 || groupMemberPeerIds.has(peerId)) &&
        (listedPeerIds === undefined || listedPeerIds.includes(peerId)) &&
        (hintedNextHops.size === 0 || hintedNextHops.has(peerId));
}

/** Both layouts' edges as one adjacency, while a replaced layout is in force and each layout carries its adjacency. */
function toALOverlapAdjacency(
    adjacencies: readonly (ALOverlayAdjacency | undefined)[]
): ALOverlayAdjacency | undefined {
    const [accepted, replaced] = adjacencies;
    if (accepted === undefined || replaced === undefined) {
        return undefined;
    }
    return {
        selfPeerId: accepted.selfPeerId,
        nextHopsBySessionId: mergeALNextHops(accepted.nextHopsBySessionId, replaced.nextHopsBySessionId)
    };
}

/** Every edge of either layout. */
export function mergeALNextHops(
    left: Readonly<Record<string, readonly string[]>>,
    right: Readonly<Record<string, readonly string[]>>
): Readonly<Record<string, readonly string[]>> {
    const sessionIds = new Set([...Object.keys(left), ...Object.keys(right)]);
    return Object.fromEntries(
        [...sessionIds].map((sessionId) => [
            sessionId,
            [...new Set([...left[sessionId] ?? [], ...right[sessionId] ?? []])]
        ])
    );
}

/**
 * One layout's children for a frozen multicast: every ownable neighbour without an adjacency, else those its adjacency
 * leads to a recipient; absent when this peer is no recipient and none of them leads to one the adjacency places,
 * which leaves the fallback to the caller. A recipient the adjacency does not place waits for a layout that does.
 */
function resolveALLayoutPrunedPeerIds(
    layout: ALLayoutChildCandidates,
    recipientPeerIds: readonly string[]
): readonly string[] | undefined {
    const { ownablePeerIds, adjacency } = layout;
    if (adjacency === undefined) {
        return ownablePeerIds;
    }
    const towardRecipients = resolveALChildPeerIdsTowardRecipients(ownablePeerIds, adjacency, recipientPeerIds);
    const placesARecipient = recipientPeerIds.some((peerId) =>
        isALSessionPlaced(adjacency.nextHopsBySessionId, peerId)
    );
    return towardRecipients.length > 0 || recipientPeerIds.includes(adjacency.selfPeerId) || !placesARecipient
        ? towardRecipients
        : undefined;
}

/** Whether every recipient some layout in force places has a path child there; an unplaced one needs none (F1). */
function hasEveryRecipientAPathChildUnlessVisited(
    layouts: readonly ALLayoutChildCandidates[],
    recipientPeerIds: readonly string[],
    isOwnableUnlessVisited: (peerId: string) => boolean
): boolean {
    const placedPeerIds = recipientPeerIds.filter((peerId) =>
        layouts.some(({ adjacency }) =>
            adjacency !== undefined && isALSessionPlaced(adjacency.nextHopsBySessionId, peerId)
        )
    );
    return placedPeerIds.every((recipientPeerId) =>
        layouts.some(({ neighborPeerIds, adjacency }) =>
            adjacency !== undefined &&
            neighborPeerIds.some((peerId) =>
                isOwnableUnlessVisited(peerId) && hasRecipientInSubtree(peerId, adjacency, new Set([recipientPeerId]))
            )
        )
    );
}

/** A layout's adjacency seen from this peer; absent when the layout carries none. */
export function toALOverlayAdjacency(
    selfPeerId: string,
    nextHopsBySessionId: Readonly<Record<string, readonly string[]>> | undefined
): ALOverlayAdjacency | undefined {
    return nextHopsBySessionId === undefined ? undefined : { selfPeerId, nextHopsBySessionId };
}

/** The one ready neighbour on this peer's route toward `originPeerId` in the layout; none when the layout does not place one. */
export function resolveALUpstreamPeerId(
    adjacency: ALOverlayAdjacency | undefined,
    originPeerId: string,
    readyPeerIds: readonly string[]
): string | undefined {
    if (adjacency === undefined || !isALSessionPlaced(adjacency.nextHopsBySessionId, originPeerId)) {
        return undefined;
    }
    const upstreamPeerIds = resolveALChildPeerIdsTowardRecipients(
        adjacency.nextHopsBySessionId[adjacency.selfPeerId] ?? [],
        adjacency,
        [originPeerId]
    ).filter((peerId) => readyPeerIds.includes(peerId));
    return upstreamPeerIds.length === 1 ? upstreamPeerIds[0] : undefined;
}

/**
 * The children whose subtree, rooted away from this peer over the adjacency the caller passes, holds one of the
 * recipients; none when this peer is every recipient. A recipient the adjacency does not place is in no subtree, so
 * no child is kept for it alone (F1). Without an adjacency every child stays: nothing proves that a pruned subtree
 * holds none of them.
 */
export function resolveALChildPeerIdsTowardRecipients(
    childPeerIds: readonly string[],
    adjacency: ALOverlayAdjacency | undefined,
    recipientPeerIds: readonly string[]
): readonly string[] {
    if (adjacency === undefined) {
        return childPeerIds;
    }
    const recipients = new Set(recipientPeerIds);
    return childPeerIds.filter((childPeerId) => hasRecipientInSubtree(childPeerId, adjacency, recipients));
}

/** Whether the adjacency places every recipient but this peer, so a walk over it can prove which ones a subtree holds. */
export function isEveryALRecipientPlaced(adjacency: ALOverlayAdjacency, recipientPeerIds: readonly string[]): boolean {
    return recipientPeerIds.every((peerId) =>
        peerId === adjacency.selfPeerId || isALSessionPlaced(adjacency.nextHopsBySessionId, peerId)
    );
}

function hasRecipientInSubtree(
    childPeerId: string,
    adjacency: ALOverlayAdjacency,
    recipients: ReadonlySet<string>
): boolean {
    return [...toALSubtreePeerIds(childPeerId, adjacency)].some((peerId) => recipients.has(peerId));
}

/**
 * The sessions of the subtree rooted at `childPeerId` away from this peer. The walk never re-enters this peer or a
 * visited peer, so it visits each session of the layout at most once.
 */
export function toALSubtreePeerIds(childPeerId: string, adjacency: ALOverlayAdjacency): ReadonlySet<string> {
    const subtree = new Set<string>();
    const pending = [childPeerId];
    for (let peerId = pending.pop(); peerId !== undefined; peerId = pending.pop()) {
        if (peerId !== adjacency.selfPeerId && !subtree.has(peerId)) {
            subtree.add(peerId);
            pending.push(...(adjacency.nextHopsBySessionId[peerId] ?? []));
        }
    }
    return subtree;
}
