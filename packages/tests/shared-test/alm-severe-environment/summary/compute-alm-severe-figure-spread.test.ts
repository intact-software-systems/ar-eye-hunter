import { expect, it } from 'vitest';

import { computeAlmSevereFigureSpread } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/summary/compute-alm-severe-figure-spread.ts';

function toValues(...values: readonly (readonly [seed: number, value: number | string])[]) {
    return values.map(([seed, value], index) => ({ runId: `run-${index}`, seed, value }));
}

it('keep the spread of one seed\'s runs apart from the spread of the seeds', () => {
    // By nearest rank the median of 10, 12, 13, 20, 40, 50 is the third; of 40 and 50 it is 40.
    const spread = computeAlmSevereFigureSpread(toValues([1, 12], [2, 40], [1, 10], [3, 20], [1, 13], [2, 50]));

    expect(spread.numbers).toEqual({ count: 6, median: 13, lowest: 10, highest: 50 });
    expect(spread.withinSeeds).toEqual([
        { seed: 1, count: 3, median: 12, lowest: 10, highest: 13 },
        { seed: 2, count: 2, median: 40, lowest: 40, highest: 50 }
    ]);
    expect(spread.betweenSeeds).toEqual({ count: 3, median: 20, lowest: 12, highest: 40 });
    expect(spread.values).toHaveLength(6);
});

it('count each result that is no number by its word, and put none in a median', () => {
    const spread = computeAlmSevereFigureSpread(
        toValues([1, 'not-recovered'], [2, 4000], [3, 'not-judged'], [4, 'not-recovered'], [5, 1000])
    );

    expect(spread.numbers).toEqual({ count: 2, median: 1000, lowest: 1000, highest: 4000 });
    expect(spread.others).toEqual([{ kind: 'not-recovered', count: 2 }, { kind: 'not-judged', count: 1 }]);
});

it('have no numbers of runs that gave none, and nothing between the seeds of one', () => {
    expect(computeAlmSevereFigureSpread(toValues([1, 'not-back']))).toMatchObject({ numbers: 'none', betweenSeeds: 'fewer-than-two-seeds' });
    expect(computeAlmSevereFigureSpread(toValues([1, 5], [1, 7])).betweenSeeds).toBe('fewer-than-two-seeds');
});
