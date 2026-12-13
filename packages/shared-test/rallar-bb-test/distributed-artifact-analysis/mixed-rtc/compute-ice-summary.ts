import type { MixedRtcObservation } from './compute-mixed-rtc-receipts.ts';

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
        const times = samples.flatMap((sample) => sample.iceRttMs === undefined ? [] : [sample.iceRttMs]).sort((a, b) =>
            a - b
        );
        const measured = times.length;
        const middle = Math.floor(measured / 2);
        let medianMs = null;
        if (measured > 0) {
            const lower = times[Math.floor((measured - 1) / 2)];
            medianMs = lower + (times[middle] - lower) / 2;
        }
        summary.push({
            route,
            samples: samples.length,
            measured,
            medianMs,
            p95Ms: measured ? times[Math.ceil(measured * 0.95) - 1] : null
        });
    }
    return summary;
}
