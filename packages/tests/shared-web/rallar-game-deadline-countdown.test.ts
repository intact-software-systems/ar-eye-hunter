import { BROWSER_SERVER_CLOCK_POLICY } from '@shared-web/browser/connection/server-clock/browser-server-clock-policy.ts';
import { RallarGameDeadlineCountdown } from '@shared-web/game/match/rallar-game-deadline-countdown.ts';
import { computeRemoteClockWindow } from '@shared/resilience/remote-clock.ts';
import { describe, expect, it } from 'vitest';

const SERVER_EPOCH_MS = 1_800_000_000_000;
const { maxRoundTripMs, maxAgeMs, maxRelativeDriftPpm, maxMonotonicErrorMs } = BROWSER_SERVER_CLOCK_POLICY;

describe('A deadline counted on after the page lost the server time', () => {
    it.each([
        ['a fresh, precise reading', 0, 0],
        ['the widest reading the clock allows', maxRoundTripMs - maxMonotonicErrorMs * 2, maxAgeMs - maxMonotonicErrorMs * 2]
    ])('is over late, never early, after %s', (_case, roundTripMs, ageMs) => {
        const page = createPage(roundTripMs, ageMs);
        // The furthest behind this page's elapsed time that the policy lets the server's time fall.
        const serverPassedMs = (elapsedMs: number) => elapsedMs * (1 - maxRelativeDriftPpm / 1_000_000);
        const deadline = { key: 'round-1', epochMs: page.earliestEpochMs + 60_000 };
        expect(page.countdown.read(deadline)?.isOver).toBe(false);
        page.loseServerTime();

        let elapsedMs = 0;
        while (page.countdown.read(deadline)?.isOver === false) {
            elapsedMs += 1;
            page.pass(1);
        }

        expect(serverPassedMs(elapsedMs)).toBeGreaterThanOrEqual(60_000);
        expect(elapsedMs).toBeLessThan(60_700);
    });

    it('has no reading under another key, nor once the device clock moves backwards', () => {
        const page = createPage(0, 0);
        const deadline = { key: 'round-1', epochMs: SERVER_EPOCH_MS + 60_000 };
        page.countdown.read(deadline);
        page.loseServerTime();
        page.pass(1_000);
        expect(page.countdown.read(deadline)?.remainingMs).toBeGreaterThan(58_900);
        page.pass(-2_000);
        expect(page.countdown.read(deadline)).toBeUndefined();
        page.pass(2_000);

        expect(page.countdown.read({ ...deadline, key: 'round-2' })).toBeUndefined();
        expect(page.countdown.read(deadline)).toBeUndefined();
    });
});

/** A page whose server time is the real window of one observation with this round trip, this old. */
function createPage(roundTripMs: number, ageMs: number) {
    let nowMonotonicMs = roundTripMs + ageMs;
    let known = true;
    const window = computeRemoteClockWindow({
        observation: {
            remoteEpochMs: SERVER_EPOCH_MS,
            requestStartedAtMonotonicMs: 0,
            responseReceivedAtMonotonicMs: roundTripMs
        },
        policy: BROWSER_SERVER_CLOCK_POLICY,
        nowMonotonicMs
    }).right;
    if (!window) {
        throw new Error('Expected a valid server-time window');
    }
    return {
        earliestEpochMs: window.earliestEpochMs,
        countdown: new RallarGameDeadlineCountdown({
            serverClock: {
                deadlineAfter: (durationMs) => known ? window.latestEpochMs + durationMs : undefined,
                compareDeadline: (deadlineEpochMs) =>
                    !known
                        ? 'unavailable'
                        : window.latestEpochMs < deadlineEpochMs
                        ? 'before'
                        : window.earliestEpochMs >= deadlineEpochMs
                        ? 'at-or-after'
                        : 'overlaps'
            },
            nowMonotonicMs: () => nowMonotonicMs
        }),
        pass: (durationMs: number) => {
            nowMonotonicMs += durationMs;
        },
        loseServerTime: () => {
            known = false;
        }
    };
}
