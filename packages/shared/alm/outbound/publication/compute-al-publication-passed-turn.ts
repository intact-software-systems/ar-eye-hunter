import type { ALPublicationPolicy } from '../../../al-contracts/publication/al-publication-policy.ts';

export interface ComputeALPublicationPassedTurnInput {
    readonly policy: ALPublicationPolicy;
    /** The last opportunity that handed values over; undefined when none did. */
    readonly lastOpportunityAtMs: number | undefined;
    readonly pathIsFull: boolean;
    readonly nowMs: number;
}

/**
 * When a due opportunity comes again because the path is full, or undefined when it takes its turn now. It passes one
 * cadence at a time, and never beyond the slowest cadence the application accepts.
 */
export function computeALPublicationPassedTurnAtMs(input: ComputeALPublicationPassedTurnInput): number | undefined {
    const { policy: { cadenceMs, slowestCadenceMs }, lastOpportunityAtMs, nowMs } = input;
    if (!input.pathIsFull || slowestCadenceMs === undefined || lastOpportunityAtMs === undefined) {
        return undefined;
    }
    const latestAtMs = lastOpportunityAtMs + slowestCadenceMs;
    return nowMs >= latestAtMs ? undefined : Math.min(nowMs + cadenceMs, latestAtMs);
}
