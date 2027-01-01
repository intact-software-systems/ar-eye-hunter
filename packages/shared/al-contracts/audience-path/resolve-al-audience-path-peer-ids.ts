import type { ALMessage } from '../al-contract.ts';
import type { ALLayoutChildCandidates, ALOverlayAdjacency } from '../resolve-al-owned-child-peer-ids.ts';
import {
    isALEdgeCopy,
    isALEdgeDeliveryFrame,
    isALEdgeEveryWayCopy,
    isALEdgeOtherWayConfirmation
} from './al-edge-delivery-type-ids.ts';
import { isALSessionPlaced } from './is-al-session-placed.ts';

export interface ResolveALAudiencePathPeerIdsInput {
    readonly msg: ALMessage;
    readonly recipientPeerIds: readonly string[];
    /** The accepted layout first, then while its overlap lasts the replaced one. */
    readonly layouts: readonly ALLayoutChildCandidates[];
    /** Undefined at the origin. */
    readonly fromPeerId: string | undefined;
    /** Undefined or empty when the carrier read no links. */
    readonly connectedPeerIds: readonly string[] | undefined;
}

/**
 * The next hops of an edge delivery frame: one shortest path to each recipient instead of every way there is, which in a
 * mesh is the whole room (D1370). A copy that names half or more of the sessions its layout places takes every way, as
 * today's sends to the room do; a confirmation takes its paths however many senders it names, and the other way too when it
 * answers such a copy. The accepted layout decides. A replaced one still in force only serves where the accepted one leads
 * nowhere: pages that followed both would pass one confirmation on over most of the mesh. Beside an open neighbour, one
 * whose link is closed stays in the answer when no other way leads to its recipient. Empty when no open neighbour leads to
 * a recipient this peer owes: the frame's two ends repair that sooner, and cheaper, than every neighbour carrying it.
 * Undefined for any other message, for a copy that is to take every way, and where no layout places a recipient, which
 * leaves the choice to the caller.
 */
export function resolveALAudiencePathPeerIds(input: ResolveALAudiencePathPeerIdsInput): readonly string[] | undefined {
    const { layouts, msg, recipientPeerIds } = input;
    if (!isALEdgeDeliveryFrame(msg) || isALEdgeEveryWayCopy(msg)) {
        return undefined;
    }
    const layoutHops = layouts.flatMap((layout) => toLayoutPaths(msg, recipientPeerIds, layout) ?? [])
        .map((paths) =>
            isALEdgeOtherWayConfirmation(msg) && paths.originPeerId === msg.id.senderId
                ? resolveTwoWaysPeerIds(input, paths)
                : resolveLayoutPathPeerIds(input, paths)
        );
    return layoutHops.find((peerIds) => peerIds.length > 0) ?? layoutHops[0];
}

interface LayoutPaths {
    readonly neighborPeerIds: readonly string[];
    readonly ownablePeerIds: readonly string[];
    readonly adjacency: ALOverlayAdjacency;
    readonly originPeerId: string;
    /** The recipients that the layout places. */
    readonly placedPeerIds: readonly string[];
    readonly originTree: ReadonlyMap<string, string>;
}

/**
 * Undefined when the layout does not place this peer or any recipient, or when a copy names half of it or more. For an
 * origin that it does not place, a newcomer, the ways start at this peer, which knows no other way then.
 */
function toLayoutPaths(
    msg: ALMessage,
    recipientPeerIds: readonly string[],
    { neighborPeerIds, ownablePeerIds, adjacency }: ALLayoutChildCandidates
): LayoutPaths | undefined {
    if (adjacency === undefined) {
        return undefined;
    }
    const { selfPeerId, nextHopsBySessionId } = adjacency;
    const originPeerId = isALSessionPlaced(nextHopsBySessionId, msg.id.senderId) ? msg.id.senderId : selfPeerId;
    const placedPeerIds = recipientPeerIds.filter((peerId) => isALSessionPlaced(nextHopsBySessionId, peerId));
    if (
        (isALEdgeCopy(msg) && recipientPeerIds.length * 2 >= Object.keys(nextHopsBySessionId).length) ||
        !isALSessionPlaced(nextHopsBySessionId, selfPeerId) ||
        placedPeerIds.length === 0
    ) {
        return undefined;
    }
    const originTree = computeShortestPathParents(originPeerId, nextHopsBySessionId, () => false);
    return {
        neighborPeerIds,
        ownablePeerIds,
        adjacency,
        originPeerId,
        placedPeerIds,
        originTree
    };
}

/**
 * Every page derives the same tree of shortest paths from the origin and serves the recipients below itself, and those
 * whose own branch the copy shows as never sent to. A copy that shows that it left the tree, around a closed link or
 * between two layouts, is carried on to every recipient it has not visited, as long as an open way avoids the sessions
 * it visited. With several recipients it can still end at a session that passed on an earlier copy.
 */
function resolveLayoutPathPeerIds(
    { msg, fromPeerId, connectedPeerIds = [] }: ResolveALAudiencePathPeerIdsInput,
    { ownablePeerIds, adjacency, placedPeerIds, originTree }: LayoutPaths
): readonly string[] {
    const { selfPeerId, nextHopsBySessionId } = adjacency;
    const onPathPeerIds = new Set(placedPeerIds.flatMap((peerId) => toPathToRoot(originTree, peerId)));
    const visitedPeerIds = new Set([...msg.diagnostics?.visitedPeerIds ?? [], msg.id.senderId, selfPeerId]);
    const leftTree = (fromPeerId !== undefined && originTree.get(selfPeerId) !== fromPeerId) ||
        hasLeftTree({ originTree, selfPeerId, visitedPeerIds, onPathPeerIds });
    const branches = placedPeerIds.filter((peerId) => !visitedPeerIds.has(peerId))
        .map((peerId) => ({ recipientPeerId: peerId, ...resolveBranch(originTree, selfPeerId, peerId) }))
        .filter(({ isBelowSelf, branchPeerId }) => isBelowSelf || leftTree || !visitedPeerIds.has(branchPeerId));
    const openPeerIds = ownablePeerIds.filter((peerId) =>
        connectedPeerIds.length === 0 || connectedPeerIds.includes(peerId)
    );
    const detours = computeShortestPathParents(
        selfPeerId,
        { ...nextHopsBySessionId, [selfPeerId]: openPeerIds },
        (_, nextPeerId) => visitedPeerIds.has(nextPeerId)
    );
    const hopPeerIds = new Set(branches.flatMap(({ recipientPeerId, isBelowSelf, branchPeerId }) => {
        if (detours.has(recipientPeerId) && !(isBelowSelf && openPeerIds.includes(branchPeerId))) {
            return [resolveBranch(detours, selfPeerId, recipientPeerId).branchPeerId];
        }
        return isBelowSelf ? [branchPeerId] : [];
    }));
    return openPeerIds.some((peerId) => hopPeerIds.has(peerId))
        ? ownablePeerIds.filter((peerId) => hopPeerIds.has(peerId))
        : [];
}

/**
 * The next hops on each recipient's first way and on one other way: the shortest that shares no page with the first, or
 * else no link. One of the two avoids any single link or page that loses everything, where the layout has a way around it.
 * Every page that holds the layout gets the same two. A page that an earlier copy was addressed to may not have got it, so
 * it is not left out here as it is elsewhere.
 */
function resolveTwoWaysPeerIds(
    { fromPeerId, connectedPeerIds = [] }: ResolveALAudiencePathPeerIdsInput,
    { neighborPeerIds, adjacency, originPeerId, placedPeerIds, originTree }: LayoutPaths
): readonly string[] {
    const { selfPeerId, nextHopsBySessionId } = adjacency;
    const hopPeerIds = new Set(placedPeerIds.flatMap((recipientPeerId) => {
        const firstWay = toPathToRoot(originTree, recipientPeerId).toReversed();
        const relayPeerIds = new Set(firstWay.slice(1, -1));
        const firstLinks = new Set(firstWay.slice(1).map((peerId, index) => toLink(firstWay[index]!, peerId)));
        const isFirstLink = (peerId: string, nextPeerId: string) => firstLinks.has(toLink(peerId, nextPeerId));
        const toOtherWay = (isAvoided: (peerId: string, nextPeerId: string) => boolean) => {
            const tree = computeShortestPathParents(originPeerId, nextHopsBySessionId, isAvoided);
            return tree.has(recipientPeerId) ? toPathToRoot(tree, recipientPeerId).toReversed() : undefined;
        };
        const otherWay = toOtherWay((peerId, next) => relayPeerIds.has(next) || isFirstLink(peerId, next)) ??
            toOtherWay(isFirstLink) ?? [];
        return [firstWay, otherWay].flatMap((way) =>
            way.includes(selfPeerId) ? way[way.indexOf(selfPeerId) + 1] ?? [] : []
        );
    }));
    return neighborPeerIds.filter((peerId) =>
        peerId !== fromPeerId && hopPeerIds.has(peerId) &&
        (connectedPeerIds.length === 0 || connectedPeerIds.includes(peerId))
    );
}

/** The same for both directions. */
function toLink(left: string, right: string): string {
    return left < right ? `${left}>${right}` : `${right}>${left}`;
}

/**
 * Each reached session's predecessor on a shortest path from `rootPeerId`. The layout's own order breaks ties, so every
 * page that holds the layout gets the same tree.
 */
function computeShortestPathParents(
    rootPeerId: string,
    nextHopsBySessionId: ALOverlayAdjacency['nextHopsBySessionId'],
    isAvoided: (peerId: string, nextPeerId: string) => boolean
): ReadonlyMap<string, string> {
    const parents = new Map<string, string>();
    const reached = [rootPeerId];
    for (const peerId of reached) {
        for (const nextPeerId of nextHopsBySessionId[peerId] ?? []) {
            if (nextPeerId !== rootPeerId && !parents.has(nextPeerId) && !isAvoided(peerId, nextPeerId)) {
                parents.set(nextPeerId, peerId);
                reached.push(nextPeerId);
            }
        }
    }
    return parents;
}

/** `peerId` and its predecessors, up to the root of the tree. */
function toPathToRoot(parents: ReadonlyMap<string, string>, peerId: string): readonly string[] {
    const path = [peerId];
    for (let parentId = parents.get(peerId); parentId !== undefined; parentId = parents.get(parentId)) {
        path.push(parentId);
    }
    return path;
}

interface HasLeftTreeInput {
    readonly originTree: ReadonlyMap<string, string>;
    readonly selfPeerId: string;
    /** With this peer. */
    readonly visitedPeerIds: ReadonlySet<string>;
    /** Every session on a path to a recipient. */
    readonly onPathPeerIds: ReadonlySet<string>;
}

/**
 * Over the tree a copy visits every predecessor of this peer and the sessions they send to, all of them on a
 * recipient's path.
 */
function hasLeftTree({ originTree, selfPeerId, visitedPeerIds, onPathPeerIds }: HasLeftTreeInput): boolean {
    const path = toPathToRoot(originTree, selfPeerId);
    return path.some((peerId) => !visitedPeerIds.has(peerId)) ||
        [...visitedPeerIds].some((peerId) =>
            !onPathPeerIds.has(peerId) || !path.includes(originTree.get(peerId) ?? peerId)
        );
}

interface RecipientBranch {
    /** The first session on the recipient's path that is not also on this peer's: whom the fork sends its copy to. */
    readonly branchPeerId: string;
    /** The paths part at this peer, so the branch is its own to send to. */
    readonly isBelowSelf: boolean;
}

function resolveBranch(
    parents: ReadonlyMap<string, string>,
    selfPeerId: string,
    recipientPeerId: string
): RecipientBranch {
    const selfPath = new Set(toPathToRoot(parents, selfPeerId));
    let branchPeerId = recipientPeerId;
    let forkPeerId = parents.get(recipientPeerId);
    while (forkPeerId !== undefined && !selfPath.has(forkPeerId)) {
        branchPeerId = forkPeerId;
        forkPeerId = parents.get(forkPeerId);
    }
    return { branchPeerId, isBelowSelf: forkPeerId === selfPeerId };
}
