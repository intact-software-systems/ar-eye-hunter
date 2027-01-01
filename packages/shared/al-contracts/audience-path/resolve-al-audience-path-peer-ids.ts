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
 * today's sends to the room do; a confirmation takes its paths however many senders it names, and the other way when it
 * answers such a copy. The accepted layout decides. A replaced one still in force only adds its path, as its way to a
 * recipient may lead through a session that left. Beside an open neighbour, one whose link is closed stays in the answer when no other way leads to its recipient.
 * Empty when no open neighbour leads to a recipient this peer owes: the frame's two ends repair that sooner, and cheaper,
 * than every neighbour carrying it. Undefined for any other message, for a copy that is to take every way, and where no
 * layout places a recipient, which leaves the choice to the caller.
 */
export function resolveALAudiencePathPeerIds(input: ResolveALAudiencePathPeerIdsInput): readonly string[] | undefined {
    const { layouts, msg, recipientPeerIds } = input;
    if (!isALEdgeDeliveryFrame(msg) || isALEdgeEveryWayCopy(msg)) {
        return undefined;
    }
    const layoutPaths = layouts.map((layout) => toLayoutPaths(msg, recipientPeerIds, layout));
    const onPathPeerIds = new Set(layoutPaths.flatMap((paths) => paths?.pathPeerIds ?? []));
    const [acceptedPathPeerIds, replacedPathPeerIds] = layoutPaths.map((paths) =>
        paths && (isALEdgeOtherWayConfirmation(msg) && paths.originPeerId === msg.id.senderId
            ? resolveOtherWayPeerIds(input, paths)
            : resolveLayoutPathPeerIds(input, paths, onPathPeerIds))
    );
    return acceptedPathPeerIds && [...new Set([...acceptedPathPeerIds, ...replacedPathPeerIds ?? []])];
}

interface LayoutPaths {
    readonly ownablePeerIds: readonly string[];
    readonly adjacency: ALOverlayAdjacency;
    readonly originPeerId: string;
    /** The recipients that the layout places. */
    readonly placedPeerIds: readonly string[];
    readonly originTree: ReadonlyMap<string, string>;
    /** The placed recipients and their predecessors in the origin's tree. */
    readonly pathPeerIds: readonly string[];
}

/**
 * Undefined when the layout does not place this peer or any recipient, or when a copy names half of it or more. For an
 * origin that it does not place, a newcomer, the ways start at this peer, which knows no other way then.
 */
function toLayoutPaths(
    msg: ALMessage,
    recipientPeerIds: readonly string[],
    { ownablePeerIds, adjacency }: ALLayoutChildCandidates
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
        ownablePeerIds,
        adjacency,
        originPeerId,
        placedPeerIds,
        originTree,
        pathPeerIds: placedPeerIds.flatMap((peerId) => toPathToRoot(originTree, peerId))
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
    { ownablePeerIds, adjacency, placedPeerIds, originTree }: LayoutPaths,
    onPathPeerIds: ReadonlySet<string>
): readonly string[] {
    const { selfPeerId, nextHopsBySessionId } = adjacency;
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
 * The next hops on each recipient's other way: the shortest one that shares no link with the first way between the two, in
 * either direction. Every page that holds the layout gets the same. Where there is none, as in a tree, the first way again.
 */
function resolveOtherWayPeerIds(
    { connectedPeerIds = [] }: ResolveALAudiencePathPeerIdsInput,
    { ownablePeerIds, adjacency, originPeerId, placedPeerIds, originTree }: LayoutPaths
): readonly string[] {
    const { selfPeerId, nextHopsBySessionId } = adjacency;
    const hopPeerIds = new Set(placedPeerIds.map((recipientPeerId) => {
        const firstWay = toPathToRoot(originTree, recipientPeerId).toReversed();
        const recipientTree = computeShortestPathParents(recipientPeerId, nextHopsBySessionId, () => false);
        const usedLinks = new Set([firstWay, toPathToRoot(recipientTree, originPeerId)].flatMap(toLinks));
        const otherTree = computeShortestPathParents(
            originPeerId,
            nextHopsBySessionId,
            (peerId, nextPeerId) => usedLinks.has(toLink(peerId, nextPeerId))
        );
        const way = otherTree.has(recipientPeerId)
            ? toPathToRoot(otherTree, recipientPeerId).toReversed()
            : firstWay;
        return way.includes(selfPeerId) ? way[way.indexOf(selfPeerId) + 1] : undefined;
    }));
    return ownablePeerIds.filter((peerId) =>
        hopPeerIds.has(peerId) && (connectedPeerIds.length === 0 || connectedPeerIds.includes(peerId))
    );
}

function toLinks(path: readonly string[]): readonly string[] {
    return path.slice(1).map((peerId, index) => toLink(path[index]!, peerId));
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
    /** Every session on a path to a recipient, in the tree of each layout this peer sends over. */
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
