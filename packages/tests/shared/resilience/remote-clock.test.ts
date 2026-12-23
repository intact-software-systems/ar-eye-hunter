import { describe, expect, it } from 'vitest';

import {
    computeRemoteClockOverlap,
    computeRemoteClockRemainingAgeMs,
    computeRemoteClockWindow
} from '@shared/resilience/remote-clock.ts';

const observation = {
    remoteEpochMs: 1_800_000_000_000,
    requestStartedAtMonotonicMs: 100,
    responseReceivedAtMonotonicMs: 120
};
const policy = { maxUncertaintyMs: 100, maxRelativeDriftPpm: 100, maxMonotonicErrorMs: 0 };

describe('remote-clock uncertainty', () => {
    it('bounds asymmetric transit without using the local wall clock', () => {
        const result = computeRemoteClockWindow({ observation, policy, nowMonotonicMs: 120, unmeasuredElapsedMs: 0 });
        expect(result.right).toEqual({ earliestEpochMs: 1_799_999_999_999, latestEpochMs: 1_800_000_000_022 });
    });

    it('advances with monotonic elapsed time and expands the drift bound', () => {
        const result = computeRemoteClockWindow({ observation, policy, nowMonotonicMs: 10_120, unmeasuredElapsedMs: 0 });
        expect(result.right).toEqual({ earliestEpochMs: 1_800_000_009_998, latestEpochMs: 1_800_000_010_023 });
    });

    it('encloses both extremes of quantized monotonic readings', () => {
        const result = computeRemoteClockWindow({
            observation,
            policy: { ...policy, maxRelativeDriftPpm: 0, maxMonotonicErrorMs: 5 },
            nowMonotonicMs: 220,
            unmeasuredElapsedMs: 0
        });
        // Independent endpoint errors permit actual elapsed time from 90 ms to 130 ms.
        expect(result.right?.earliestEpochMs).toBeLessThanOrEqual(1_800_000_000_090);
        expect(result.right?.latestEpochMs).toBeGreaterThanOrEqual(1_800_000_000_130);
        expect(result.right!.latestEpochMs - result.right!.earliestEpochMs).toBeLessThanOrEqual(44);
    });

    it.each([
        // 20 ms of transit, 10 ms of reading error and 2 ms of rounding: just over 32 ms at the answer.
        { maxUncertaintyMs: 32, nowMonotonicMs: 120 },
        // The reading error of the age counts once the sample ages: just over 42 ms.
        { maxUncertaintyMs: 42, nowMonotonicMs: 220 }
    ])('refuses a sample whose true uncertainty could exceed policy: %j', ({ nowMonotonicMs, ...limits }) => {
        expect(
            computeRemoteClockWindow({
                observation,
                policy: { ...policy, ...limits, maxMonotonicErrorMs: 5 },
                nowMonotonicMs,
                unmeasuredElapsedMs: 0
            }).left
        ).toBeDefined();
    });

    it.each([
        ['stale sample', { nowMonotonicMs: 400_000 }],
        ['a sample from before a sleep', { unmeasuredElapsedMs: 100 }],
        ['negative unmeasured time', { unmeasuredElapsedMs: -1 }],
        ['non-finite unmeasured time', { unmeasuredElapsedMs: NaN }],
        ['backward monotonic time', { nowMonotonicMs: 119 }],
        ['non-finite time', { nowMonotonicMs: NaN }],
        ['excessive transit', { observation: { ...observation, requestStartedAtMonotonicMs: 0 } }],
        ['reversed request interval', { observation: { ...observation, requestStartedAtMonotonicMs: 121 } }],
        ['invalid remote time', { observation: { ...observation, remoteEpochMs: -1 } }],
        ['overflow', { observation: { ...observation, remoteEpochMs: Number.MAX_SAFE_INTEGER } }],
        ['invalid policy', { policy: { ...policy, maxRelativeDriftPpm: -1 } }],
        ['invalid precision', { policy: { ...policy, maxMonotonicErrorMs: -1 } }]
    ])('refuses %s rather than claiming current time', (_name, changes) => {
        expect(computeRemoteClockWindow({ observation, policy, nowMonotonicMs: 120, unmeasuredElapsedMs: 0, ...changes }).left)
            .toBeDefined();
    });
});

describe('remote-clock overlap', () => {
    const slowRequest = { observation, unmeasuredElapsedMs: 0 };
    const slowReply = {
        observation: { remoteEpochMs: 1_800_000_000_001, requestStartedAtMonotonicMs: 121, responseReceivedAtMonotonicMs: 140 },
        unmeasuredElapsedMs: 0
    };
    const driftless = { policy: { ...policy, maxRelativeDriftPpm: 0 }, nowMonotonicMs: 140 };

    it.each([[[slowRequest, slowReply]], [[slowReply, slowRequest]]])('takes the better of each bound in either order', (readings) => {
        const alone = readings.map((reading) => computeRemoteClockWindow({ ...driftless, ...reading }).right);
        expect(alone).toContainEqual({ earliestEpochMs: 1_800_000_000_019, latestEpochMs: 1_800_000_000_041 });
        expect(alone).toContainEqual({ earliestEpochMs: 1_800_000_000_000, latestEpochMs: 1_800_000_000_021 });

        expect(computeRemoteClockOverlap({ ...driftless, readings }).right)
            .toEqual({ earliestEpochMs: 1_800_000_000_019, latestEpochMs: 1_800_000_000_021 });
    });

    it('refuses readings that contradict each other', () => {
        const stepped = { ...slowReply, observation: { ...slowReply.observation, remoteEpochMs: 1_799_999_999_990 } };

        expect(computeRemoteClockOverlap({ ...driftless, readings: [slowRequest, stepped] }).left)
            .toEqual(['Remote clock observations no longer overlap.']);
    });
});

describe('remote-clock width limit', () => {
    const driftPerMs = policy.maxRelativeDriftPpm / 1_000_000;

    it.each([0, 0.3, 10, 41.7])('returns no wider window, and then no age left, with %d ms of sleep', (unmeasuredElapsedMs) => {
        const outcomes = new Set<string>();
        const transitMs = observation.responseReceivedAtMonotonicMs - observation.requestStartedAtMonotonicMs;
        const limitAgeMs = (policy.maxUncertaintyMs - transitMs - unmeasuredElapsedMs) / (2 * driftPerMs);
        for (let ageMs = limitAgeMs - 25_000; ageMs < limitAgeMs + 5_000; ageMs += 7.37) {
            const reading = { observation, unmeasuredElapsedMs };
            const input = { policy, nowMonotonicMs: observation.responseReceivedAtMonotonicMs + ageMs };
            const window = computeRemoteClockWindow({ ...input, ...reading }).right;
            outcomes.add(window === undefined ? 'refused' : 'returned');
            if (window === undefined) {
                expect(computeRemoteClockRemainingAgeMs({ ...input, readings: [reading] })).toBeLessThanOrEqual(0);
            }
            else {
                expect(window.latestEpochMs - window.earliestEpochMs).toBeLessThanOrEqual(policy.maxUncertaintyMs);
            }
        }
        expect(outcomes).toEqual(new Set(['returned', 'refused']));
    });
});

describe('remote-clock remaining age', () => {
    it('counts down to the instant drift has widened the window to the limit', () => {
        const reading = { observation, unmeasuredElapsedMs: 0 };
        const input = { readings: [reading], policy, nowMonotonicMs: 120 };
        const remainingAgeMs = computeRemoteClockRemainingAgeMs(input);
        // Rounding widens a window by less than 2 ms, which drift takes 10 s to do.
        const roundingAgeMs = 10_000;

        // 78 ms are left of the 100 ms limit, and 100 ppm each way widens the window by 0.2 ms a second.
        expect(remainingAgeMs).toBeCloseTo(390_000, -2);
        const readAt = (nowMonotonicMs: number) => computeRemoteClockWindow({ ...reading, policy, nowMonotonicMs });
        expect(readAt(120 + remainingAgeMs - roundingAgeMs - 1).right).toBeDefined();
        expect(readAt(120 + remainingAgeMs + 1).left).toEqual(['Remote clock observation has expired.']);
        expect(computeRemoteClockRemainingAgeMs({ ...input, nowMonotonicMs: 121 + remainingAgeMs })).toBeLessThan(0);
    });

    it('widens only the latest bound by time that monotonic time missed', () => {
        const input = { observation, policy, nowMonotonicMs: 120, unmeasuredElapsedMs: 0 };
        const awake = computeRemoteClockWindow(input).right!;
        const slept = computeRemoteClockWindow({ ...input, unmeasuredElapsedMs: 50 }).right!;

        expect(slept.earliestEpochMs).toBe(awake.earliestEpochMs);
        expect(slept.latestEpochMs).toBeGreaterThanOrEqual(awake.latestEpochMs + 50);
    });
});
