/** What a member received in a run's window. A figure per unit is undefined when no unit came. */
export interface WireBudgetRunFigures {
    readonly compression: string;
    readonly unitsPerSecond: number;
    /** Everything received, for each unit. */
    readonly wireBytesPerUnit: number | undefined;
    readonly plainBytesPerUnit: number | undefined;
    readonly wireBytesPerSecond: number;
    /** The next two say whether the units or the traffic beside them grew. */
    readonly deflatedBytesPerUnit: number | undefined;
    readonly otherDeflatedBytesPerSecond: number;
}

export interface WireBudgetReading {
    readonly figures: WireBudgetRunFigures;
    /** Why the window is not what the budget is for, or its count is not to be trusted. */
    readonly refusal: string | undefined;
    /** Why a figure within the limits proves nothing. One above them does also then. */
    readonly refusalToPass: string | undefined;
}

/**
 * The least part of what the browser received that the connections must have counted. A count that missed bytes would pass
 * any limit. The browser stamps what it received up to 60 ms after the proxy, so what arrives at an edge of the window can
 * be in one count only: that took up to 1.7% off in the recorded windows. The smallest steady traffic beside a Town match's
 * frames, the director's heartbeats, is over 4%, so a proxy that misses it is caught.
 */
const MINIMUM_COUNTED_SHARE = 0.97;

export function isCountWhole(countedBytes: number, browserBytes: number): boolean {
    return browserBytes > 0 && countedBytes >= MINIMUM_COUNTED_SHARE * browserBytes;
}
