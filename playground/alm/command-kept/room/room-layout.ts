/** A layout as the server gives it: each player's direct neighbours, by the order in which the players joined. */
export type RoomLayout = readonly (readonly number[])[];

export function toRoomLayout(
    nextHopsBySessionId: Readonly<Record<string, readonly string[]>>,
    sessionIds: readonly string[]
): RoomLayout {
    return sessionIds.map((sessionId) =>
        (nextHopsBySessionId[sessionId] ?? []).map((other) => sessionIds.indexOf(other)).toSorted((a, b) => a - b)
    );
}

/**
 * The players by their place in a tree: the one with the most neighbours first, and of equals the one nearer to the
 * others. Two trees of the same form give the same places, whoever joined first.
 */
export function toPlayersByPlace(layout: RoomLayout): readonly number[] {
    const hopsToAll = layout.map((_, player) => countHopsToAll(layout, player));
    return layout.map((_, player) => player).toSorted((a, b) =>
        layout[b]!.length - layout[a]!.length || hopsToAll[a]! - hopsToAll[b]! || a - b
    );
}

/** The number of neighbours at each place, such as `3,2,1,1,1`. */
export function toLayoutForm(layout: RoomLayout): string {
    return toPlayersByPlace(layout).map((player) => layout[player]!.length).join(',');
}

function countHopsToAll(layout: RoomLayout, player: number): number {
    const hops = new Map([[player, 0]]);
    for (const [at, distance] of hops) {
        for (const next of layout[at]!) {
            if (!hops.has(next)) {
                hops.set(next, distance + 1);
            }
        }
    }
    return hops.size < layout.length ? Infinity : [...hops.values()].reduce((sum, distance) => sum + distance, 0);
}
