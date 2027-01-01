import type { ALOverlayAdjacency } from '../resolve-al-owned-child-peer-ids.ts';

/**
 * Each reached session's predecessor on a shortest path from `rootPeerId`. The layout's own order breaks ties, so every
 * page that holds the layout gets the same tree.
 */
export function computeShortestPathParents(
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
export function toPathToRoot(parents: ReadonlyMap<string, string>, peerId: string): readonly string[] {
    const path = [peerId];
    for (let parentId = parents.get(peerId); parentId !== undefined; parentId = parents.get(parentId)) {
        path.push(parentId);
    }
    return path;
}
