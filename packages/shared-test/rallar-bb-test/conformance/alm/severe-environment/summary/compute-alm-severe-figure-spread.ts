import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';
import { computeNumberExtrema } from '@shared/measurement/compute-number-extrema.ts';

/** One run's value of a figure: a number, or the word for a result that is none, as `not-recovered`. */
export interface AlmSevereFigureValue {
    readonly runId: string;
    readonly seed: number;
    readonly value: number | string;
}

export interface AlmSevereNumberSpread {
    readonly count: number;
    /** By nearest rank, so it is a value that was measured: of an even count, the lower of the two in the middle. */
    readonly median: number;
    readonly lowest: number;
    readonly highest: number;
}

/** What the runs of one cell gave for one figure. */
export interface AlmSevereFigureSpread {
    readonly values: readonly AlmSevereFigureValue[];
    /** Over the values that are numbers, and so never without the count of the others beside it. */
    readonly numbers: AlmSevereNumberSpread | 'none';
    /** Every value that is no number, counted by its word. */
    readonly others: readonly Readonly<{ kind: string; count: number; }>[];
    /** One entry per seed with several numbers: how far apart runs of one schedule are. */
    readonly withinSeeds: readonly (AlmSevereNumberSpread & Readonly<{ seed: number; }>)[];
    /** Over the seeds' own medians: how far apart the schedules are. */
    readonly betweenSeeds: AlmSevereNumberSpread | 'fewer-than-two-seeds';
}

export function computeAlmSevereFigureSpread(values: readonly AlmSevereFigureValue[]): AlmSevereFigureSpread {
    const numbers = toNumbers(values);
    const bySeed = [...Map.groupBy(values, ({ seed }) => seed)]
        .sort(([left], [right]) => left - right)
        .flatMap(([seed, ofSeed]) => {
            const spread = computeNumberSpread(toNumbers(ofSeed));
            return spread === undefined ? [] : [{ seed, ...spread }];
        });
    const others = values.flatMap(({ value }) => typeof value === 'string' ? [value] : []);
    return {
        values,
        numbers: computeNumberSpread(numbers) ?? 'none',
        others: [...Map.groupBy(others, (kind) => kind)].map(([kind, { length }]) => ({ kind, count: length })),
        withinSeeds: bySeed.filter(({ count }) => count > 1),
        betweenSeeds: bySeed.length < 2
            ? 'fewer-than-two-seeds'
            : computeNumberSpread(bySeed.map(({ median }) => median)) ?? 'fewer-than-two-seeds'
    };
}

function toNumbers(values: readonly AlmSevereFigureValue[]): readonly number[] {
    return values.flatMap(({ value }) => typeof value === 'number' ? [value] : []);
}

function computeNumberSpread(numbers: readonly number[]): AlmSevereNumberSpread | undefined {
    const median = computeNearestRank(numbers, 0.5);
    const extrema = computeNumberExtrema(numbers);
    return median === undefined || extrema === undefined
        ? undefined
        : { count: numbers.length, median, lowest: extrema.min, highest: extrema.max };
}
