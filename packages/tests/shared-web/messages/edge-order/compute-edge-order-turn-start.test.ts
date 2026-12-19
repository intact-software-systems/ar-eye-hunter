import { describe, expect, it } from 'vitest';

import {
    computeEdgeOrderTurnStart,
    type EdgeOrderTurnStartInput
} from '@shared-web/browser/messages/edge-order/compute-edge-order-turn-start.ts';

/** The connect's clock reads 1 000 000 when the page's own clock reads 5 000, unless a case steps it. */
const DECIDED_AT_MS = 1_000_000;
const QUEUED_AT_MONOTONIC_MS = 5_000;

function computeStart(input: Partial<EdgeOrderTurnStartInput>): number {
    return computeEdgeOrderTurnStart({
        decidedAtMs: DECIDED_AT_MS,
        previousTurn: undefined,
        queuedAtMonotonicMs: QUEUED_AT_MONOTONIC_MS,
        startsAtMonotonicMs: QUEUED_AT_MONOTONIC_MS,
        queuedAtMs: DECIDED_AT_MS,
        ...input
    });
}

describe('computeEdgeOrderTurnStart', () => {
    it('starts a stream\'s first turn at its decided instant plus the time it waited to start', () => {
        expect(computeStart({ startsAtMonotonicMs: QUEUED_AT_MONOTONIC_MS + 40 })).toBe(DECIDED_AT_MS + 40);
    });

    it('starts a turn queued behind a running one where that one ended, plus the time it then waited', () => {
        const start = computeStart({
            previousTurn: { atMs: 1_000_300, atMonotonicMs: 5_300 },
            startsAtMonotonicMs: 5_310
        });

        expect(start).toBe(1_000_310);
    });

    it('starts a turn of an idle stream at its decided instant plus the time it waited', () => {
        const start = computeStart({
            previousTurn: { atMs: 999_000, atMonotonicMs: 4_000 },
            startsAtMonotonicMs: QUEUED_AT_MONOTONIC_MS + 2
        });

        expect(start).toBe(DECIDED_AT_MS + 2);
    });

    it('starts a turn a late wake decided for before the idle stream\'s last turn ended where that turn ended', () => {
        // The wake planned for 999 500 runs at 1 001 000; the turn before ended at 1 000 200 on the timeline.
        const start = computeStart({
            decidedAtMs: 999_500,
            queuedAtMs: 1_001_000,
            previousTurn: { atMs: 1_000_200, atMonotonicMs: 4_200 }
        });

        expect(start).toBe(1_000_200);
    });

    it('lets a clock that stepped back while the stream was idle bring the turn before no later than the queue reading', () => {
        // The turn before ended at 1 000 000; the clock then stepped back 50 ms, and the turn was decided after it.
        const start = computeStart({
            decidedAtMs: 999_950,
            queuedAtMs: 999_950,
            previousTurn: { atMs: DECIDED_AT_MS, atMonotonicMs: QUEUED_AT_MONOTONIC_MS }
        });

        expect(start).toBe(999_950);
    });

    it('keeps the run time of the turn before when the clock stepped back after the turn was queued', () => {
        // Queued at 1 000 000 behind a listener that ran 2 500 ms; the clock's step back is not read here at all.
        const start = computeStart({
            previousTurn: { atMs: 1_002_500, atMonotonicMs: 7_500 },
            startsAtMonotonicMs: 7_500
        });

        expect(start).toBe(1_002_500);
    });

    it.each([
        { queuedAtMs: undefined, start: 1_000_300 },
        { queuedAtMs: 999_000, start: 999_000 }
    ])('bounds the turn before by the queue reading only while that clock can be read: $queuedAtMs', ({ queuedAtMs, start }) => {
        const computed = computeStart({
            decidedAtMs: 999_000,
            queuedAtMs,
            previousTurn: { atMs: 1_000_300, atMonotonicMs: 4_000 }
        });

        expect(computed).toBe(start);
    });

    it.each([
        { case: 'the queue reading', previousEndsAtMonotonicMs: 4_000, previousEndsAtMs: 999_000 },
        { case: 'the end of the turn before', previousEndsAtMonotonicMs: 5_300, previousEndsAtMs: 1_000_300 }
    ])('counts the time a turn waited from the later of its queueing and the end of the turn before: $case', (input) => {
        const readyAtMonotonicMs = Math.max(QUEUED_AT_MONOTONIC_MS, input.previousEndsAtMonotonicMs);
        const start = computeStart({
            previousTurn: { atMs: input.previousEndsAtMs, atMonotonicMs: input.previousEndsAtMonotonicMs },
            startsAtMonotonicMs: readyAtMonotonicMs + 30
        });

        expect(start).toBe(Math.max(DECIDED_AT_MS, input.previousEndsAtMs) + 30);
    });
});
