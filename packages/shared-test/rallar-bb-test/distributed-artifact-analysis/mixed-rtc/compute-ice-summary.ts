import type { MixedRtcObservation } from './compute-mixed-rtc-receipts.ts';
import { computeDurationSummary } from './timing/compute-duration-summary.ts';

export interface IceRouteSummary {
    readonly route: MixedRtcObservation['route'];
    readonly samples: number;
    readonly measured: number;
    readonly medianMs: number | null;
    readonly p95Ms: number | null;
}

export function computeIceSummary(observations: readonly MixedRtcObservation[]): IceRouteSummary[] {
    const summary: IceRouteSummary[] = [];
    for (const route of ['direct', 'TURN', 'unknown'] as const) {
        const samples = observations.filter((sample) => sample.route === route);
        if (!samples.length) {
            continue;
        }
        const times = samples.flatMap((sample) => sample.iceRttMs === undefined ? [] : [sample.iceRttMs]);
        const { measured, median, p95 } = computeDurationSummary(times);
        summary.push({ route, samples: samples.length, measured, medianMs: median, p95Ms: p95 });
    }
    return summary;
}
