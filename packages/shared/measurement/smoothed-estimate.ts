import { Either } from '../resilience/Either.ts';
import { isFiniteNonNegative } from './bounded-histogram-number-guards.ts';

/** A smoothed mean of the samples recorded so far and their smoothed mean deviation from it. */
export interface SmoothedEstimate {
    readonly mean: number;
    readonly variation: number;
    readonly sampleCount: number;
}

/** The share of each new sample in the mean and of each new deviation in the variation, each above 0 and at most 1. */
export interface SmoothedEstimateGains {
    readonly mean: number;
    readonly variation: number;
}

/** The gains RFC 6298 recommends for a round-trip time: alpha 1/8 for the mean, beta 1/4 for the variation. */
export const RFC_6298_SMOOTHED_ESTIMATE_GAINS: SmoothedEstimateGains = { mean: 1 / 8, variation: 1 / 4 };

/**
 * The estimate after one more sample, in the form of RFC 6298: the first sample is the mean and half of it the
 * variation; a later one moves the variation by its deviation from the mean before it, then the mean.
 */
export function computeSmoothedEstimateAfter(
    estimate: SmoothedEstimate | undefined,
    sample: number,
    gains: SmoothedEstimateGains
): Either<string, SmoothedEstimate> {
    if (!isFiniteNonNegative(sample)) {
        return Either.ofLeft('A smoothed estimate records only a finite number of at least 0');
    }
    if (estimate === undefined) {
        return Either.ofRight({ mean: sample, variation: sample / 2, sampleCount: 1 });
    }
    return Either.ofRight({
        mean: (1 - gains.mean) * estimate.mean + gains.mean * sample,
        variation: (1 - gains.variation) * estimate.variation + gains.variation * Math.abs(estimate.mean - sample),
        sampleCount: estimate.sampleCount + 1
    });
}
