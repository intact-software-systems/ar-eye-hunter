import {
    describe,
    expect,
    it
} from 'vitest';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import {
    isWorldMotion,
    toWorldMotion
} from '../../../../apps/dropworks/src/challenges/challenge-world.ts';
import { DrawbridgePhysics } from '../../../../apps/dropworks/src/challenges/drawbridge-physics.ts';
import { computeSimplifiedStroke } from '../../../../apps/dropworks/src/drawing/ink.ts';

describe('Dropworks drawn ink bodies', () => {
    it('a hoop retains its hole and hangs on the exposed bridge peg', () => {
        const points = Array.from({ length: 41 }, (_, i) => ({
            x: 2.75 + Math.cos(i * Math.PI / 20) * 0.52,
            y: 3.85 + Math.sin(i * Math.PI / 20) * 0.55
        }));
        const simulation = new DrawbridgePhysics([{ style: 'paint', points: computeSimplifiedStroke(points) }]);
        for (let i = 0; i < 360; i++) {
            simulation.step();
        }
        const [, , bridgeAngle] = toWorldMotion(simulation).props.bridge;
        expect(bridgeAngle).toBeGreaterThan(0.3);
        expect(simulation.ink[0].getWorldCenter().y).toBeGreaterThan(1);
    });

    it('retracing the same line adds ink mass without multiplying its ground contacts', () => {
        const left = { x: 12, y: 0.075 };
        const right = { x: 13, y: 0.075 };
        const single = new DrawbridgePhysics([{ style: 'paint', points: [left, right] }]);
        const retraced = new DrawbridgePhysics([{ style: 'paint', points: [left, right, left, right] }]);
        expect(Math.abs(retraced.ink[0].getMass() - 3 * single.ink[0].getMass())).toBeLessThan(1e-8);
        expect(Math.abs(retraced.ink[0].getInertia() - 3 * single.ink[0].getInertia())).toBeLessThan(1e-8);
        single.step();
        retraced.step();
        expect(retraced.world.getContactCount()).toBe(single.world.getContactCount());
    });
});

describe('Dropworks motion frame decoding', () => {
    it('accepts a motion frame whose every body has a finite pose', () => {
        const motion = { props: { vase: [10.55, 2.55, 0, true] }, ink: [[9.2, 6.7, 0.1, false]] };
        expect(isWorldMotion(motion)).toBe(true);
        const withInk = (ink: readonly ApiJsonValue[]) => ({ props: {}, ink });
        expect(isWorldMotion(withInk([[9.2, 6.7, 0.1]]))).toBe(false);
        expect(isWorldMotion(withInk([[9.2, 6.7, 0.1, 'yes']]))).toBe(false);
        expect(isWorldMotion(withInk([[9.2, '6.7', 0.1, true]]))).toBe(false);
        expect(isWorldMotion(withInk([[9.2, Number.POSITIVE_INFINITY, 0.1, true]]))).toBe(false);
        expect(isWorldMotion({ props: { vase: [1, 2, 3] }, ink: [] })).toBe(false);
        expect(isWorldMotion({ props: [], ink: [] })).toBe(false);
        expect(isWorldMotion(null)).toBe(false);
    });
});
