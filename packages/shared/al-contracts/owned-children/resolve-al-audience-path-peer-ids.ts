import type { ALMessage } from '../al-contract.ts';
import { resolveALRequestedAckAlgo } from '../normalize-al-qos-policy.ts';
import { isALSessionPlaced } from './is-al-session-placed.ts';
import type { ALLayoutChildCandidates, ALOverlayAdjacency } from './resolve-al-owned-child-peer-ids.ts';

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
 * The next hops of an unreceipted multicast that names fewer than half of the sessions its layout places: one shortest
 * path to each recipient instead of every way there is, which in a mesh is the whole room (D1370). The accepted layout
 * decides. A replaced one still in force only adds its path, as its way to a recipient may lead through a session that
 * left. A neighbour whose link is closed stays in the answer when no other way leads to its recipient. Undefined for any
 * other message, and when no open neighbour leads to a recipient this peer owes, which leaves the choice to the caller.
 */
export function resolveALAudiencePathPeerIds(input: ResolveALAudiencePathPeerIdsInput): readonly string[] | undefined {
    const { layouts, msg, recipientPeerIds } = input;
    if ((resolveALRequestedAckAlgo(msg) ?? 'none') !== 'none') {
        return undefined;
    }
    const layoutPaths = layouts.map((layout) => toLayoutPaths(msg.id.senderId, recipientPeerIds, layout));
    const onPathPeerIds = new Set(layoutPaths.flatMap((paths) => paths?.recipientPaths.flat() ?? []));
    const [acceptedPathPeerIds, replacedPathPeerIds] = layoutPaths.map((paths) =>
        paths && resolveLayoutPathPeerIds(input, paths, onPathPeerIds)
    );
    return acceptedPathPeerIds && [...new Set([...acceptedPathPeerIds, ...replacedPathPeerIds ?? []])];
}

interface LayoutPaths {
    readonly ownablePeerIds: readonly string[];
    readonly adjacency: ALOverlayAdjacency;
    readonly originTree: ReadonlyMap<string, string>;
    /** Per recipient that the layout places: itself and its predecessors in the origin's tree. */
    readonly recipientPaths: readonly (readonly [string, ...string[]])[];
}

/** Undefined when the layout does not place this peer, the origin or any recipient, or when half of it or more is named. */
function toLayoutPaths(
    originPeerId: string,
    recipientPeerIds: readonly string[],
    { ownablePeerIds, adjacency }: ALLayoutChildCandidates
): LayoutPaths | undefined {
    if (adjacency === undefined) {
        return undefined;
    }
    const { selfPeerId, nextHopsBySessionId } = adjacency;
    const placedPeerIds = recipientPeerIds.filter((peerId) => isALSessionPlaced(nextHopsBySessionId, peerId));
    if (
        recipientPeerIds.length * 2 >= Object.keys(nextHopsBySessionId).length ||
        !isALSessionPlaced(nextHopsBySessionId, originPeerId) ||
        !isALSessionPlaced(nextHopsBySessionId, selfPeerId) ||
        placedPeerIds.length === 0
    ) {
        return undefined;
    }
    const originTree = computeShortestPathParents(originPeerId, nextHopsBySessionId, new Set());
    return {
        ownablePeerIds,
        adjacency,
        originTree,
        recipientPaths: placedPeerIds.map((peerId) => toPathToRoot(originTree, peerId))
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
    { ownablePeerIds, adjacency, originTree, recipientPaths }: LayoutPaths,
    onPathPeerIds: ReadonlySet<string>
): readonly string[] | undefined {
    const { selfPeerId, nextHopsBySessionId } = adjacency;
    const visitedPeerIds = new Set([...msg.diagnostics?.visitedPeerIds ?? [], msg.id.senderId, selfPeerId]);
    const leftTree = (fromPeerId !== undefined && originTree.get(selfPeerId) !== fromPeerId) ||
        hasLeftTree({ originTree, selfPeerId, visitedPeerIds, onPathPeerIds });
    const branches = recipientPaths.map(([peerId]) => peerId).filter((peerId) => !visitedPeerIds.has(peerId))
        .map((peerId) => ({ recipientPeerId: peerId, ...resolveBranch(originTree, selfPeerId, peerId) }))
        .filter(({ isBelowSelf, branchPeerId }) => isBelowSelf || leftTree || !visitedPeerIds.has(branchPeerId));
    const openPeerIds = ownablePeerIds.filter((peerId) =>
        connectedPeerIds.length === 0 || connectedPeerIds.includes(peerId)
    );
    const hopPeerIds = new Set(branches.map(({ recipientPeerId, isBelowSelf, branchPeerId }) => {
        const ownBranchPeerId = isBelowSelf ? branchPeerId : undefined;
        if (ownBranchPeerId !== undefined && openPeerIds.includes(ownBranchPeerId)) {
            return ownBranchPeerId;
        }
        return resolveDetourPeerId({
            selfPeerId,
            recipientPeerId,
            nextHopsBySessionId: { ...nextHopsBySessionId, [selfPeerId]: openPeerIds },
            visitedPeerIds,
            recipientPaths
        }) ?? ownBranchPeerId;
    }));
    return branches.length > 0 && !openPeerIds.some((peerId) => hopPeerIds.has(peerId))
        ? undefined
        : ownablePeerIds.filter((peerId) => hopPeerIds.has(peerId));
}

/**
 * Each reached session's predecessor on a shortest path from `rootPeerId`. The layout's own order breaks ties, so every
 * page that holds the layout gets the same tree.
 */
function computeShortestPathParents(
    rootPeerId: string,
    nextHopsBySessionId: ALOverlayAdjacency['nextHopsBySessionId'],
    avoidedPeerIds: ReadonlySet<string>
): ReadonlyMap<string, string> {
    const parents = new Map<string, string>();
    const reached = [rootPeerId];
    for (const peerId of reached) {
        for (const nextPeerId of nextHopsBySessionId[peerId] ?? []) {
            if (nextPeerId !== rootPeerId && !parents.has(nextPeerId) && !avoidedPeerIds.has(nextPeerId)) {
                parents.set(nextPeerId, peerId);
                reached.push(nextPeerId);
            }
        }
    }
    return parents;
}

/** `peerId` and its predecessors, up to the root of the tree. */
function toPathToRoot(parents: ReadonlyMap<string, string>, peerId: string): readonly [string, ...string[]] {
    const path: [string, ...string[]] = [peerId];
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

interface ResolveDetourPeerIdInput {
    readonly selfPeerId: string;
    readonly recipientPeerId: string;
    /** The layout, with this peer's open links only. */
    readonly nextHopsBySessionId: ALOverlayAdjacency['nextHopsBySessionId'];
    readonly visitedPeerIds: ReadonlySet<string>;
    readonly recipientPaths: readonly (readonly string[])[];
}

/**
 * The next hop of a shortest open way to the recipient that visits no session twice. A session passes on its first copy
 * only, so a way past the sessions on another recipient's path is the second choice: they get a copy of their own.
 */
function resolveDetourPeerId(input: ResolveDetourPeerIdInput): string | undefined {
    const { selfPeerId, recipientPeerId, nextHopsBySessionId, visitedPeerIds, recipientPaths } = input;
    const ownPath = recipientPaths.find(([peerId]) => peerId === recipientPeerId) ?? [];
    const otherPathPeerIds = recipientPaths.flat().filter((peerId) => !ownPath.includes(peerId));
    const detours = [new Set([...visitedPeerIds, ...otherPathPeerIds]), visitedPeerIds]
        .map((avoidedPeerIds) => computeShortestPathParents(selfPeerId, nextHopsBySessionId, avoidedPeerIds))
        .find((parents) => parents.has(recipientPeerId));
    return detours && resolveBranch(detours, selfPeerId, recipientPeerId).branchPeerId;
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
