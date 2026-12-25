/** The positions `from` to `to`, both included. */
export type PositionRange = readonly [from: number, to: number];

/** Adds one position to sorted, separate ranges, joining the ranges it touches. */
export function toRangesWith(ranges: readonly PositionRange[], position: number): readonly PositionRange[] {
    const before = ranges.filter(([, to]) => to < position - 1);
    const after = ranges.filter(([from]) => from > position + 1);
    const touching = ranges.slice(before.length, ranges.length - after.length);
    const from = Math.min(position, ...touching.map(([start]) => start));
    const to = Math.max(position, ...touching.map(([, end]) => end));
    return [...before, [from, to], ...after];
}

/** Forgets every position below `lowest`. */
export function toRangesFrom(ranges: readonly PositionRange[], lowest: number): readonly PositionRange[] {
    return ranges.filter(([, to]) => to >= lowest).map(([from, to]) => [Math.max(from, lowest), to]);
}

export function isPositionInRanges(ranges: readonly PositionRange[], position: number): boolean {
    return ranges.some(([from, to]) => from <= position && position <= to);
}

/** Whether a position from `from` up to the last one in `ranges` is missing. */
export function hasPositionGap(ranges: readonly PositionRange[], from: number): boolean {
    const wanted = toRangesFrom(ranges, from);
    return wanted.length > 1 || (wanted[0]?.[0] ?? from) > from;
}
