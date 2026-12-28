import { Either } from './Either.ts';

export interface RemoteClockObservation {
    readonly remoteEpochMs: number;
    readonly requestStartedAtMonotonicMs: number;
    readonly responseReceivedAtMonotonicMs: number;
}

export interface RemoteClockPolicy {
    /**
     * The widest window still returned: the round trip, plus the drift and sleep since the answer, plus rounding. One
     * limit, because a reader of the window needs its width, not why it is wide.
     */
    readonly maxUncertaintyMs: number;
    /** Bound on remote elapsed time relative to local monotonic elapsed time, in parts per million. */
    readonly maxRelativeDriftPpm: number;
    /** Maximum absolute quantization/measurement error of each monotonic reading. */
    readonly maxMonotonicErrorMs: number;
}

export interface RemoteClockWindow {
    readonly earliestEpochMs: number;
    readonly latestEpochMs: number;
}

/**
 * Where an inclusive deadline falls against a remote clock window: `before` and `at-or-after` hold for every instant
 * in the window, `overlaps` holds for some, and `unavailable` means there is no calibrated window.
 */
export type RemoteClockDeadlineComparison = 'before' | 'overlaps' | 'at-or-after' | 'unavailable';

export interface RemoteClockReading {
    readonly observation: RemoteClockObservation;
    /** Time since the request that monotonic time may have missed, as while a device sleeps; zero where it cannot. */
    readonly unmeasuredElapsedMs: number;
}

export interface ComputeRemoteClockWindowInput extends RemoteClockReading {
    readonly policy: RemoteClockPolicy;
    readonly nowMonotonicMs: number;
}

/** Several readings of one remote clock. Each is true on its own, so the time lies where all of them allow it. */
export interface ComputeRemoteClockOverlapInput {
    readonly readings: readonly RemoteClockReading[];
    readonly policy: RemoteClockPolicy;
    readonly nowMonotonicMs: number;
}

interface RemoteClockBounds {
    readonly window: RemoteClockWindow;
    /** Before the window's bounds are rounded outwards to whole milliseconds. */
    readonly uncertaintyMs: number;
}

/** Bounds assume an uncached millisecond-resolution remote observation and the policy's relative clock-rate bound. */
export function computeRemoteClockWindow(
    input: ComputeRemoteClockWindowInput
): Either<readonly string[], RemoteClockWindow> {
    return computeRemoteClockOverlap({
        readings: [input],
        policy: input.policy,
        nowMonotonicMs: input.nowMonotonicMs
    });
}

/** The limit applies to the overlap: a reading that is too wide by now can still give one of its bounds. */
export function computeRemoteClockOverlap(
    input: ComputeRemoteClockOverlapInput
): Either<readonly string[], RemoteClockWindow> {
    const issues = validateRemoteClockReadings(input);
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    const { window } = computeRemoteClockBounds(input);
    if (
        !Number.isSafeInteger(window.earliestEpochMs) || window.earliestEpochMs < 0 ||
        !Number.isSafeInteger(window.latestEpochMs)
    ) {
        return Either.ofLeft(['Remote clock bounds exceed the supported epoch range.']);
    }
    if (window.earliestEpochMs > window.latestEpochMs) {
        return Either.ofLeft(['Remote clock observations no longer overlap.']);
    }
    return Either.ofRight(window);
}

/**
 * How long drift alone takes to widen the readings' overlap to the limit; not above zero once no window is returned.
 * Rounding can end the window earlier, by the time drift takes to widen it by 2 ms.
 */
export function computeRemoteClockRemainingAgeMs(input: ComputeRemoteClockOverlapInput): number {
    const { maxUncertaintyMs, maxRelativeDriftPpm } = input.policy;
    const bounds = computeRemoteClockBounds(input);
    const remainingAgeMs = (maxUncertaintyMs - bounds.uncertaintyMs) / (2 * maxRelativeDriftPpm / 1_000_000);
    return exceedsLimit(bounds, input.policy) ? Math.min(0, remainingAgeMs) : remainingAgeMs;
}

function computeRemoteClockBounds(input: ComputeRemoteClockOverlapInput): RemoteClockBounds {
    const { readings, policy, nowMonotonicMs } = input;
    const driftRate = policy.maxRelativeDriftPpm / 1_000_000;
    const intervalErrorMs = policy.maxMonotonicErrorMs * 2;
    // Relative to one whole-millisecond epoch, because an epoch in a double leaves too few digits for fractions.
    const baseEpochMs = readings[0]?.observation.remoteEpochMs ?? 0;
    let earliestMs = -Infinity;
    let latestMs = Infinity;
    for (const { observation, unmeasuredElapsedMs } of readings) {
        const remoteMs = observation.remoteEpochMs - baseEpochMs;
        const sinceResponseMs = nowMonotonicMs - observation.responseReceivedAtMonotonicMs;
        const sinceRequestMs = nowMonotonicMs - observation.requestStartedAtMonotonicMs;
        const leastElapsedMs = Math.max(0, sinceResponseMs - intervalErrorMs) * (1 - driftRate) - 1;
        const mostElapsedMs = (sinceRequestMs + intervalErrorMs + unmeasuredElapsedMs) * (1 + driftRate) + 1;
        earliestMs = Math.max(earliestMs, remoteMs + leastElapsedMs);
        latestMs = Math.min(latestMs, remoteMs + mostElapsedMs);
    }
    return {
        window: {
            earliestEpochMs: baseEpochMs + Math.floor(earliestMs),
            latestEpochMs: baseEpochMs + Math.ceil(latestMs)
        },
        uncertaintyMs: latestMs - earliestMs
    };
}

function exceedsLimit({ window }: RemoteClockBounds, policy: RemoteClockPolicy): boolean {
    return window.latestEpochMs - window.earliestEpochMs > policy.maxUncertaintyMs;
}

function validateRemoteClockReadings(input: ComputeRemoteClockOverlapInput): readonly string[] {
    const { policy } = input;
    const issues = input.readings.flatMap((reading) => validateRemoteClockReading(reading, input));
    if (
        !Number.isFinite(policy.maxUncertaintyMs) || policy.maxUncertaintyMs <= 0 ||
        !Number.isFinite(policy.maxRelativeDriftPpm) || policy.maxRelativeDriftPpm < 0 ||
        policy.maxRelativeDriftPpm >= 1_000_000 ||
        !Number.isFinite(policy.maxMonotonicErrorMs) || policy.maxMonotonicErrorMs < 0
    ) {
        issues.push('Remote clock policy must have a positive uncertainty limit and a relative drift rate below one.');
    }
    if (issues.length === 0 && exceedsLimit(computeRemoteClockBounds(input), policy)) {
        issues.push('Remote clock observation has expired.');
    }
    return issues;
}

function validateRemoteClockReading(
    reading: RemoteClockReading,
    { policy, nowMonotonicMs }: ComputeRemoteClockOverlapInput
): readonly string[] {
    const { observation, unmeasuredElapsedMs } = reading;
    const issues: string[] = [];
    if (!Number.isSafeInteger(observation.remoteEpochMs) || observation.remoteEpochMs < 0) {
        issues.push('Remote time must be a nonnegative integer epoch in milliseconds.');
    }
    if (
        [nowMonotonicMs, observation.requestStartedAtMonotonicMs, observation.responseReceivedAtMonotonicMs]
            .some((value) => !Number.isFinite(value) || value < 0) ||
        observation.responseReceivedAtMonotonicMs < observation.requestStartedAtMonotonicMs ||
        nowMonotonicMs < observation.responseReceivedAtMonotonicMs
    ) {
        issues.push('Clock observation must have a finite, ordered monotonic request interval.');
    }
    if (!Number.isFinite(unmeasuredElapsedMs) || unmeasuredElapsedMs < 0) {
        issues.push('Unmeasured elapsed time must be finite and nonnegative.');
    }
    const atResponse = computeRemoteClockBounds({
        readings: [{ observation, unmeasuredElapsedMs: 0 }],
        policy,
        nowMonotonicMs: observation.responseReceivedAtMonotonicMs
    });
    if (exceedsLimit(atResponse, policy)) {
        issues.push('Remote clock request exceeds the allowed round-trip time.');
    }
    return issues;
}
