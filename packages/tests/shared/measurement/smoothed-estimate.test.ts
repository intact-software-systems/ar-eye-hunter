import { describe, expect, it } from 'vitest';

import {
    computeSmoothedEstimateAfter,
    RFC_6298_SMOOTHED_ESTIMATE_GAINS,
    type SmoothedEstimate
} from '@shared/measurement/smoothed-estimate.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

function recordAll(samples: readonly number[]): SmoothedEstimate | undefined {
    return samples.reduce<SmoothedEstimate | undefined>(
        (estimate, sample) => computeSmoothedEstimateAfter(estimate, sample, RFC_6298_SMOOTHED_ESTIMATE_GAINS).right,
        undefined
    );
}

describe('computeSmoothedEstimateAfter', () => {
    it('reads the first sample as the mean and half of it as the variation', () => {
        const first = computeSmoothedEstimateAfter(undefined, 120, RFC_6298_SMOOTHED_ESTIMATE_GAINS);

        expect(first.right).toEqual({ mean: 120, variation: 60, sampleCount: 1 });
    });

    it('moves the variation by the deviation from the mean before the sample, then the mean', () => {
        const second = computeSmoothedEstimateAfter(
            { mean: 100, variation: 50, sampleCount: 1 },
            180,
            RFC_6298_SMOOTHED_ESTIMATE_GAINS
        );

        expect(second.right).toEqual({ mean: 110, variation: 57.5, sampleCount: 2 });
    });

    it('weights the mean and the variation by the gains its caller declares', () => {
        const after = computeSmoothedEstimateAfter(
            { mean: 100, variation: 40, sampleCount: 3 },
            200,
            { mean: 0.5, variation: 1 }
        );

        expect(after.right).toEqual({ mean: 150, variation: 100, sampleCount: 4 });
    });

    it('keeps a constant sample as the mean while the variation decays towards 0', () => {
        const steady = recordAll(new Array<number>(40).fill(80));

        expect(steady?.mean).toBe(80);
        expect(steady?.variation).toBeLessThan(0.001);
        expect(steady?.sampleCount).toBe(40);
    });

    it('settles near the mean of seeded samples, with a variation near their mean deviation', () => {
        const random = createSeededRandom(6298);
        const samples = Array.from({ length: 400 }, () => 150 + (random() - 0.5) * 80);

        const settled = recordAll(samples);

        // Uniform samples 40 either side of 150 deviate from it by 20 on average.
        expect(settled?.mean).toBeGreaterThan(135);
        expect(settled?.mean).toBeLessThan(165);
        expect(settled?.variation).toBeGreaterThan(10);
        expect(settled?.variation).toBeLessThan(30);
    });

    it('records a sample of 0', () => {
        const after = computeSmoothedEstimateAfter({ mean: 8, variation: 4, sampleCount: 1 }, 0, {
            mean: 0.5,
            variation: 0.5
        });

        expect(after.right).toEqual({ mean: 4, variation: 6, sampleCount: 2 });
    });

    it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
        'refuses the sample %s as a value and names no estimate',
        (sample) => {
            const refused = computeSmoothedEstimateAfter(
                { mean: 100, variation: 50, sampleCount: 1 },
                sample,
                RFC_6298_SMOOTHED_ESTIMATE_GAINS
            );

            expect(refused.right).toBeUndefined();
            expect(refused.left).toBe('A smoothed estimate records only a finite number of at least 0');
        }
    );

    it('gives the same estimate for the same samples', () => {
        const samples = [40, 90, 15, 300, 62];

        expect(recordAll(samples)).toEqual(recordAll(samples));
    });
});
