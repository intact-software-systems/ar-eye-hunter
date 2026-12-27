/** The golden ratio's fraction: repeated steps of it around a circle leave no part of the circle long unvisited. */
const SPREAD_STEP = (Math.sqrt(5) - 1) / 2;

export interface ComputeALPublicationHandOverInput<T extends { readonly streamKey: string; }> {
    /** What the opportunity selected: the streams in the order of their turns, each stream's values side by side. */
    readonly selected: readonly T[];
    /** Where among those streams the hand-over starts, from 0 up to but not including 1. */
    readonly spread: number;
}

export interface ALPublicationHandOver<T> {
    readonly ordered: readonly T[];
    /** Where the lane's next spread hand-over starts. */
    readonly nextSpread: number;
}

/**
 * Starts the hand-over at another stream each time and wraps round; each stream keeps its own order. A carrier that
 * refuses what is over its rate without telling the page refuses the tail, which is then not the same streams each
 * time (D1381).
 */
export function computeALPublicationHandOver<T extends { readonly streamKey: string; }>(
    input: ComputeALPublicationHandOverInput<T>
): ALPublicationHandOver<T> {
    const { selected, spread } = input;
    const streamKeys = [...new Set(selected.map(({ streamKey }) => streamKey))];
    const firstStreamKey = streamKeys[Math.floor(spread * streamKeys.length)];
    const start = selected.findIndex(({ streamKey }) => streamKey === firstStreamKey);
    return {
        ordered: [...selected.slice(start), ...selected.slice(0, start)],
        nextSpread: (spread + SPREAD_STEP) % 1
    };
}
