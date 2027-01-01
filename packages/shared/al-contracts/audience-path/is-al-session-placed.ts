/**
 * Whether a layout's adjacency places `peerId`: it has a row with at least one edge. A row with no edges places it
 * nowhere, since no subtree can hold it (F1).
 */
export function isALSessionPlaced(
    nextHopsBySessionId: Readonly<Record<string, readonly string[]>>,
    peerId: string
): boolean {
    return Object.hasOwn(nextHopsBySessionId, peerId) && nextHopsBySessionId[peerId]?.length !== 0;
}
