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
    /** Of each member the figures are of, because their mean hides one with too few beside one with too many. */
    readonly unitsPerSecondByMember: readonly number[];
    /** Why the window is not what the budget is for, or its count is not to be trusted. */
    readonly refusal: string | undefined;
    /** Why a figure within the limits proves nothing. One above them does also then. */
    readonly refusalToPass: string | undefined;
}

/**
 * Whether a connection's count holds what the browser received over it. One that missed bytes would pass any limit. The
 * browser stamps what it received up to 60 ms after the proxy, so what arrives as the window opens can be missing from the
 * count alone: the minimum share leaves room for that.
 */
export function isCountWhole(countedBytes: number, browserBytes: number, minimumShare: number): boolean {
    return browserBytes > 0 && countedBytes >= minimumShare * browserBytes;
}
