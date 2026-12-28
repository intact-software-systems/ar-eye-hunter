import type { Either } from '@shared/resilience/Either.ts';
import {
    computeRemoteClockWindow,
    type RemoteClockObservation,
    type RemoteClockPolicy
} from '@shared/resilience/remote-clock.ts';

/** What one answered `GET /api/time` says of an agent's clock. */
export interface RallarBlackBoxClockReading {
    /** The API's clock less the agent's: added to a reading of the agent's clock, it places it on the API's. */
    readonly offsetMs: number;
    /** The true offset lies within this of `offsetMs`, on either side. */
    readonly uncertaintyMs: number;
    /** The agent's own clock at that reading: the offset holds at that instant. */
    readonly measuredAtEpochMs: number;
}

/** An agent's clock against the API's, the value of `clock.offset`: the narrowest reading it had. */
export interface RallarBlackBoxClockOffset extends RallarBlackBoxClockReading {
    /** The clock the offset leads to: the one `GET /api/time` answers. */
    readonly reference: 'api-time';
}

/**
 * A round trip of up to 498 ms, and 4 ms of measurement and whole-millisecond ends: a slower answer says too little of
 * an agent's clock, though the product's own connection clock still takes one of up to about 1 s. The window is read at
 * the instant the round trip ends, so no drift rate acts.
 */
const CLOCK_READING_POLICY: RemoteClockPolicy = {
    maxUncertaintyMs: 502,
    maxRelativeDriftPpm: 0,
    maxMonotonicErrorMs: 1
};

/** The greatest `uncertaintyMs` a reading states: half of the widest window and the agent's own millisecond. */
export const RALLAR_BLACK_BOX_CLOCK_OFFSET_MAX_UNCERTAINTY_MS = Math.ceil(
    (CLOCK_READING_POLICY.maxUncertaintyMs + 1) / 2
);

/**
 * `observation.responseReceivedAtMonotonicMs` is a monotonic reading taken after the agent read `agentEpochMs`, which it
 * did after the answer arrived: the agent's reading then lies between the API's and the end of the round trip, whatever
 * the page did in between. That reading is a whole millisecond the true instant is up to one after.
 */
export function computeRallarBlackBoxClockReading(
    observation: RemoteClockObservation,
    agentEpochMs: number
): Either<readonly string[], RallarBlackBoxClockReading> {
    return computeRemoteClockWindow({
        observation,
        unmeasuredElapsedMs: 0,
        policy: CLOCK_READING_POLICY,
        nowMonotonicMs: observation.responseReceivedAtMonotonicMs
    }).mapRight(({ earliestEpochMs, latestEpochMs }) => {
        const leastOffsetMs = earliestEpochMs - agentEpochMs - 1;
        const greatestOffsetMs = latestEpochMs - agentEpochMs;
        const offsetMs = Math.round((leastOffsetMs + greatestOffsetMs) / 2);
        return {
            offsetMs,
            uncertaintyMs: Math.max(greatestOffsetMs - offsetMs, offsetMs - leastOffsetMs),
            measuredAtEpochMs: agentEpochMs
        };
    });
}

/** Every reading's bounds hold the true offset, so the narrowest is adopted and none is averaged with another. */
export function resolveNarrowestRallarBlackBoxClockReading(
    readings: readonly RallarBlackBoxClockReading[]
): RallarBlackBoxClockReading | undefined {
    return readings.reduce<RallarBlackBoxClockReading | undefined>(
        (narrowest, reading) =>
            narrowest === undefined || reading.uncertaintyMs < narrowest.uncertaintyMs ? reading : narrowest,
        undefined
    );
}
