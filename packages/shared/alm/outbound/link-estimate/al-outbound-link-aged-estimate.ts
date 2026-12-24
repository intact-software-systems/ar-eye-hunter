import {
    computeSmoothedEstimateAfter,
    type SmoothedEstimate,
    type SmoothedEstimateGains
} from '../../../measurement/smoothed-estimate.ts';
import { Either } from '../../../resilience/Either.ts';

/** A smoothed estimate and the instant of the sample that last moved it: a receipt latency, or a share of messages. */
export interface ALOutboundLinkAgedEstimate {
    readonly estimate: SmoothedEstimate;
    readonly lastSampleAtMonotonicMs: number;
}

export interface ALOutboundLinkAgedSample {
    readonly value: number;
    readonly atMonotonicMs: number;
}

export interface ALOutboundLinkAgedEstimateConfig {
    readonly idleAfterMs: number;
    readonly gains: SmoothedEstimateGains;
}

/** How long ago the estimate's last sample was. An instant before that sample reads 0: an age is never negative. */
export function computeALOutboundLinkAgedEstimateAgeMs(
    aged: ALOutboundLinkAgedEstimate,
    atMonotonicMs: number
): number {
    return Math.max(0, atMonotonicMs - aged.lastSampleAtMonotonicMs);
}

/** An estimate whose last sample is older than the idle bound states nothing of what it measures as it is now. */
export function isALOutboundLinkAgedEstimateIdle(
    aged: ALOutboundLinkAgedEstimate,
    atMonotonicMs: number,
    idleAfterMs: number
): boolean {
    return computeALOutboundLinkAgedEstimateAgeMs(aged, atMonotonicMs) > idleAfterMs;
}

/** The estimate after one more sample: an idle one starts again from this sample, as one with none does. */
export function computeALOutboundLinkAgedEstimateAfter(
    aged: ALOutboundLinkAgedEstimate | undefined,
    sample: ALOutboundLinkAgedSample,
    config: ALOutboundLinkAgedEstimateConfig
): Either<string, ALOutboundLinkAgedEstimate> {
    const current =
        aged === undefined || isALOutboundLinkAgedEstimateIdle(aged, sample.atMonotonicMs, config.idleAfterMs)
            ? undefined
            : aged.estimate;
    return computeSmoothedEstimateAfter(current, sample.value, config.gains)
        .mapRight((estimate) => ({ estimate, lastSampleAtMonotonicMs: sample.atMonotonicMs }));
}
