import { describe, expect, it } from 'vitest';

import { FixedStepClock } from '../../../../shared/resilience/timing/fixed-step-clock.ts';

function countSteps(clock: FixedStepClock): number {
    let steps = 0;
    while (clock.consumeStep()) {
        steps += 1;
    }
    return steps;
}

describe('fixed-step clock', () => {
    it('turns elapsed frame time into whole steps and carries the remainder to the next frame', () => {
        const clock = new FixedStepClock({ stepSeconds: 0.25, maxFrameSeconds: 1 }, 1000);

        expect(clock.advance(1625)).toBe(0.625);
        expect(countSteps(clock)).toBe(2);
        expect(clock.advance(1750)).toBe(0.125);
        expect(countSteps(clock)).toBe(1);
        expect(clock.advance(1750)).toBe(0);
        expect(countSteps(clock)).toBe(0);
    });

    it('caps a long frame so a stalled tab does not replay its whole gap', () => {
        const clock = new FixedStepClock({ stepSeconds: 0.25, maxFrameSeconds: 0.5 }, 0);

        expect(clock.advance(10_000)).toBe(0.5);
        expect(countSteps(clock)).toBe(2);
        expect(clock.advance(10_250)).toBe(0.25);
        expect(countSteps(clock)).toBe(1);
    });

    // A browser stamps a frame with its start, which can precede an origin read during that frame.
    it('counts a frame stamped before the origin as no time, so the next frame owes nothing', () => {
        const clock = new FixedStepClock({ stepSeconds: 0.25, maxFrameSeconds: 1 }, 1000);

        expect(clock.advance(950)).toBe(0);
        expect(countSteps(clock)).toBe(0);
        expect(clock.advance(1200)).toBe(0.25);
        expect(countSteps(clock)).toBe(1);
    });

    it('discards pending time without moving the time origin', () => {
        const clock = new FixedStepClock({ stepSeconds: 0.25, maxFrameSeconds: 1 }, 0);

        clock.advance(625);
        expect(clock.consumeStep()).toBe(true);
        clock.discardPending();
        expect(clock.consumeStep()).toBe(false);
        expect(clock.advance(750)).toBe(0.125);
        expect(countSteps(clock)).toBe(0);
    });

    it('restarts from a new origin with nothing pending', () => {
        const clock = new FixedStepClock({ stepSeconds: 0.25, maxFrameSeconds: 0.5 }, 0);

        clock.advance(625);
        clock.reset(5000);
        expect(clock.advance(5250)).toBe(0.25);
        expect(countSteps(clock)).toBe(1);
    });
});
