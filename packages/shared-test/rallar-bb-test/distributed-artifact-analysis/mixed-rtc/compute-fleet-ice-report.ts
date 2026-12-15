import { computeIceSummary, type IceRouteSummary } from './compute-ice-summary.ts';
import type { MixedRoster } from './compute-mixed-fleet.ts';
import type { MixedRtcObservation } from './compute-mixed-rtc-receipts.ts';

export interface FleetIceReport {
    readonly runId: string;
    readonly observations: readonly MixedRtcObservation[];
    readonly routes: readonly IceRouteSummary[];
    readonly coverage: {
        readonly planned: number;
        readonly sampled: number;
        readonly measured: number;
        readonly observers: readonly IceObserver[];
    };
}

interface IceObserver {
    readonly agentId: string;
    readonly provider: keyof MixedRoster;
    readonly routes: readonly IceRouteSummary[];
    readonly measured: boolean;
}

export function computeFleetIceReport(
    runId: string,
    roster: MixedRoster,
    observations: readonly MixedRtcObservation[]
): FleetIceReport {
    const observationsByAgent = Map.groupBy(observations, (sample) => sample.agentId);
    const observers: IceObserver[] = [];
    for (const provider of ['github', 'cloudflare'] as const) {
        for (const agentId of roster[provider]) {
            const samples = observationsByAgent.get(agentId) ?? [];
            observers.push({
                agentId,
                provider,
                routes: computeIceSummary(samples),
                measured: samples.some(isMeasuredKnownRoute)
            });
        }
    }
    return {
        runId,
        observations: observations.map(({ agentId, route, iceRttMs }) => ({ agentId, route, iceRttMs })),
        routes: computeIceSummary(observations),
        coverage: {
            planned: observers.length,
            sampled: observers.filter((observer) => observer.routes.length > 0).length,
            measured: observers.filter((observer) => observer.measured).length,
            observers
        }
    };
}

export function isMeasuredKnownRoute(sample: MixedRtcObservation): boolean {
    return sample.route !== 'unknown' && sample.iceRttMs !== undefined;
}
