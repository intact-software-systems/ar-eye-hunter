import { expect, it } from 'vitest';

import { computeModelMotion, type ModelMotionState } from '../../game-assets/model-motion.ts';

const durations = { Idle: 1, Walk: 1, Jump: 1, Land: 1, Interact: 1 };

it.each([true, false])('counts the midpoint once per uninterrupted gesture, including overshoot (layered %s)', (layered) => {
    let state: ModelMotionState | undefined;
    function step(elapsedSeconds: number, action?: 'Interact' | 'Jump' | 'Land') {
        state = computeModelMotion(state, { elapsedSeconds, speed: 1.5, action }, { durations, layered });
        return state?.marker.count;
    }

    expect(step(0.49, 'Interact')).toBe(0);
    expect(step(0.49, 'Interact')).toBe(0);
    expect(step(0.01)).toBe(1);
    expect(step(0)).toBe(1);
    expect(step(0.12)).toBe(1);
    expect(step(1.2, 'Interact')).toBe(2);
    expect(step(0.2, 'Interact')).toBe(2);
    expect(step(0.3, 'Jump')).toBe(2);
    expect(step(0.7, 'Interact')).toBe(2);
    expect(step(0.49, 'Interact')).toBe(2);
    expect(step(1, 'Land')).toBe(2);
    expect(step(0, 'Interact')).toBe(2);
    for (let i = 0; i < 500; i++) {
        step(0.001);
    }
    expect(step(0)).toBe(3);
    expect(step(0.6)).toBe(3);
});

it('ignores Interact on a model without the clip', () => {
    const motion = { speed: 0, elapsedSeconds: 1, action: 'Interact' } as const;
    const state = computeModelMotion(undefined, motion, { durations: { Orbit: 6 }, layered: false });
    expect(state?.marker.count).toBe(0);
    expect(state?.clip).toBe('Orbit');
});
