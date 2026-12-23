import { Either } from './Either.ts';

export interface RemoteClockObservation {
    readonly remoteEpochMs: number;
    readonly requestStartedAtMonotonicMs: number;
    readonly responseReceivedAtMonotonicMs: number;
}

export interface RemoteClockPolicy {
    /**
     * The widest window still used: the round trip, plus the drift and sleep since the answer. One limit, because a
     * reader of the window needs its width, not why it is wide.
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

export interface ComputeRemoteClockWindowInput {
    readonly observation: RemoteClockObservation;
    readonly policy: RemoteClockPolicy;
    readonly nowMonotonicMs: number;
    /** Time since the request that monotonic time may have missed, as while a device sleeps; zero where it cannot. */
    readonly unmeasuredElapsedMs: number;
}

interface RemoteClockBounds {
    readonly earliestEpochMs: number;
    readonly latestEpochMs: number;
    readonly uncertaintyMs: number;
}

/** Bounds assume an uncached millisecond-resolution remote observation and the policy's relative clock-rate bound. */
export function computeRemoteClockWindow(
    input: ComputeRemoteClockWindowInput
): Either<readonly string[], RemoteClockWindow> {
    const issues = validateRemoteClockObservation(input);
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    const bounds = computeRemoteClockBounds(input);
    const earliestEpochMs = Math.floor(bounds.earliestEpochMs);
    const latestEpochMs = Math.ceil(bounds.latestEpochMs);
    if (!Number.isSafeInteger(earliestEpochMs) || earliestEpochMs < 0 || !Number.isSafeInteger(latestEpochMs)) {
        return Either.ofLeft(['Remote clock bounds exceed the supported epoch range.']);
    }
    return Either.ofRight({ earliestEpochMs, latestEpochMs });
}

/** How long drift alone takes to widen an observation's window to the limit; below zero once it is past it. */
export function computeRemoteClockRemainingAgeMs(input: ComputeRemoteClockWindowInput): number {
    const wideningPerMs = 2 * input.policy.maxRelativeDriftPpm / 1_000_000;
    return (input.policy.maxUncertaintyMs - computeRemoteClockBounds(input).uncertaintyMs) / wideningPerMs;
}

function computeRemoteClockBounds(input: ComputeRemoteClockWindowInput): RemoteClockBounds {
    const { observation, policy, nowMonotonicMs, unmeasuredElapsedMs } = input;
    const ageMs = nowMonotonicMs - observation.responseReceivedAtMonotonicMs;
    const roundTripMs = observation.responseReceivedAtMonotonicMs - observation.requestStartedAtMonotonicMs;
    const driftRate = policy.maxRelativeDriftPpm / 1_000_000;
    const intervalErrorMs = policy.maxMonotonicErrorMs * 2;
    const leastElapsedMs = Math.max(0, ageMs - intervalErrorMs) * (1 - driftRate) - 1;
    const mostElapsedMs = (ageMs + roundTripMs + intervalErrorMs + unmeasuredElapsedMs) * (1 + driftRate) + 1;
    return {
        earliestEpochMs: observation.remoteEpochMs + leastElapsedMs,
        latestEpochMs: observation.remoteEpochMs + mostElapsedMs,
        uncertaintyMs: mostElapsedMs - leastElapsedMs
    };
}

function validateRemoteClockObservation(input: ComputeRemoteClockWindowInput): readonly string[] {
    const { observation, policy, nowMonotonicMs, unmeasuredElapsedMs } = input;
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
    if (
        !Number.isFinite(policy.maxUncertaintyMs) || policy.maxUncertaintyMs <= 0 ||
        !Number.isFinite(policy.maxRelativeDriftPpm) || policy.maxRelativeDriftPpm < 0 ||
        policy.maxRelativeDriftPpm >= 1_000_000 ||
        !Number.isFinite(policy.maxMonotonicErrorMs) || policy.maxMonotonicErrorMs < 0
    ) {
        issues.push('Remote clock policy must have a positive uncertainty limit and a relative drift rate below one.');
    }
    if (!Number.isFinite(unmeasuredElapsedMs) || unmeasuredElapsedMs < 0) {
        issues.push('Unmeasured elapsed time must be finite and nonnegative.');
    }
    const atResponse = { ...input, nowMonotonicMs: observation.responseReceivedAtMonotonicMs, unmeasuredElapsedMs: 0 };
    if (computeRemoteClockBounds(atResponse).uncertaintyMs > policy.maxUncertaintyMs) {
        issues.push('Remote clock request exceeds the allowed round-trip time.');
    }
    else if (computeRemoteClockBounds(input).uncertaintyMs > policy.maxUncertaintyMs) {
        issues.push('Remote clock observation has expired.');
    }
    return issues;
}
