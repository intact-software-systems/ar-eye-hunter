import {
    computeSmoothedEstimateAfter,
    type SmoothedEstimate,
    type SmoothedEstimateGains
} from '../../../measurement/smoothed-estimate.ts';
import { Either } from '../../../resilience/Either.ts';

/** The receipt latency of one path: its estimate and the instant of the sample that last moved it. */
export interface ALOutboundLinkLatency {
    readonly estimate: SmoothedEstimate;
    readonly lastSampleAtMonotonicMs: number;
}

export interface ALOutboundLinkLatencySample {
    readonly latencyMs: number;
    readonly atMonotonicMs: number;
}

export interface ALOutboundLinkLatencyConfig {
    readonly idleAfterMs: number;
    readonly gains: SmoothedEstimateGains;
}

/** A path whose last sample is older than the idle bound states nothing of the path as it is now. */
export function isALOutboundLinkLatencyIdle(
    latency: ALOutboundLinkLatency,
    atMonotonicMs: number,
    idleAfterMs: number
): boolean {
    return atMonotonicMs - latency.lastSampleAtMonotonicMs > idleAfterMs;
}

/** The path after one more sample: an idle path starts again from this sample, as a path with none does. */
export function computeALOutboundLinkLatencyAfter(
    latency: ALOutboundLinkLatency | undefined,
    sample: ALOutboundLinkLatencySample,
    config: ALOutboundLinkLatencyConfig
): Either<string, ALOutboundLinkLatency> {
    const current =
        latency === undefined || isALOutboundLinkLatencyIdle(latency, sample.atMonotonicMs, config.idleAfterMs)
            ? undefined
            : latency.estimate;
    return computeSmoothedEstimateAfter(current, sample.latencyMs, config.gains)
        .mapRight((estimate) => ({ estimate, lastSampleAtMonotonicMs: sample.atMonotonicMs }));
}
