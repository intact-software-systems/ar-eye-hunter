import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';
import { computeNumberExtrema } from '@shared/measurement/compute-number-extrema.ts';

/** Below this count the nearest rank of the 95th percentile is the largest sample itself. */
const FEWEST_SAMPLES_OF_P95 = 20;

/** A 95th percentile by nearest rank. */
export interface AlmSevereP95 {
    readonly value: number;
    /** The value is then the largest sample, and no percentile. */
    readonly tooFewSamples: boolean;
}

/**
 * Delivered ages in milliseconds. Both percentiles are nearest ranks, so each is an age that was measured; the median
 * of an even count is the lower of the two in the middle, and one sample has a median.
 */
export type AlmSevereAge =
    | Readonly<{ kind: 'no-samples'; }>
    | Readonly<{ kind: 'recorded'; count: number; median: number; p95: AlmSevereP95; max: number; }>;

export function computeAlmSevereAge(agesMs: readonly number[]): AlmSevereAge {
    const median = computeNearestRank(agesMs, 0.5);
    const p95 = computeNearestRank(agesMs, 0.95);
    const extrema = computeNumberExtrema(agesMs);
    if (median === undefined || p95 === undefined || extrema === undefined) {
        return { kind: 'no-samples' };
    }
    return {
        kind: 'recorded',
        count: agesMs.length,
        median,
        p95: { value: p95, tooFewSamples: agesMs.length < FEWEST_SAMPLES_OF_P95 },
        max: extrema.max
    };
}
