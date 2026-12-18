import { computeNearestRankIndex } from '../../../../../shared/measurement/compute-nearest-rank.ts';

export interface DurationSummary {
    readonly measured: number;
    readonly median: number | null;
    readonly p95: number | null;
    readonly max: number | null;
}

export function computeDurationSummary(values: readonly number[]): DurationSummary {
    const measured = values.length;
    const p95 = computeNearestRankIndex(measured, 0.95);
    if (p95 === undefined) {
        return { measured, median: null, p95: null, max: null };
    }
    const sorted = values.toSorted((a, b) => a - b);
    const lower = sorted[Math.floor((measured - 1) / 2)];
    const upper = sorted[Math.floor(measured / 2)];
    return { measured, median: lower + (upper - lower) / 2, p95: sorted[p95], max: sorted[measured - 1] };
}
