import { expect, it } from 'vitest';

import { pose } from '../../../../../apps/fjordfall/creature/play/pose.ts';

const neutral = { lift: 0, stretch: 1, tilt: 0, open: 1, gaze: 0 };

it('keeps the whole creature still through the hop and idle with reduced motion', () => {
    for (let elapsed = 0; elapsed <= 12000; elapsed += 20) {
        expect(pose(elapsed, true)).toEqual(neutral);
    }
});

it('crouches and blinks, springs up with a tilt, then lands and takes a smaller bounce', () => {
    expect(pose(0, false)).toEqual(neutral);
    const crouch = pose(100, false);
    expect(crouch.lift).toBe(0);
    expect(crouch.stretch).toBeLessThan(.95);
    expect(crouch.open).toBeLessThan(.3);

    const spring = pose(200, false);
    const peak = pose(350, false);
    expect(spring.stretch).toBeGreaterThan(1.05);
    expect(spring.lift).toBeGreaterThan(0);
    expect(peak.lift).toBeGreaterThan(.18);
    expect(peak.lift).toBeGreaterThan(spring.lift);
    expect(peak.lift).toBeGreaterThan(pose(500, false).lift);
    expect(Math.abs(peak.tilt)).toBeGreaterThan(.05);
    expect(peak.open).toBeGreaterThan(.95);

    const landing = pose(600, false);
    expect(landing.lift).toBe(0);
    expect(landing.stretch).toBeLessThan(.95);
    const bounce = pose(740, false);
    expect(bounce.lift).toBeGreaterThan(.01);
    expect(bounce.lift).toBeLessThan(peak.lift / 2);
    expect(pose(1000, false)).toEqual(neutral);
});

it('rests between occasional blinks and glances without repeating the hop', () => {
    const idle = Array.from({ length: 1200 }, (_, i) => pose(1000 + i * 10, false));
    expect(idle.every(({ lift, stretch, tilt }) => lift === 0 && stretch === 1 && tilt === 0)).toBe(true);
    expect(idle.some(({ open }) => open < .2)).toBe(true);
    expect(idle.some(({ gaze }) => gaze > .1)).toBe(true);
    expect(idle.some(({ gaze }) => gaze < -.1)).toBe(true);
    expect(idle.filter(({ open, gaze }) => open === 1 && gaze === 0).length).toBeGreaterThan(idle.length / 2);
});

it('moves smoothly within the body and eye limits even across idle cycles', () => {
    let previous = neutral;
    let highest = 0;
    for (let elapsed = 0; elapsed <= 22000; elapsed += 5) {
        const frame = pose(elapsed, false);
        highest = Math.max(highest, frame.lift);
        expect(frame.lift).to.be.within(0, .28);
        expect(frame.stretch).to.be.within(.8, 1.18);
        expect(frame.tilt).to.be.within(-.16, .16);
        expect(frame.open).to.be.within(.05, 1.1);
        expect(frame.gaze).to.be.within(-.24, .24);

        expect(Math.abs(frame.lift - previous.lift)).toBeLessThan(.02);
        expect(Math.abs(frame.stretch - previous.stretch)).toBeLessThan(.05);
        expect(Math.abs(frame.tilt - previous.tilt)).toBeLessThan(.02);
        expect(Math.abs(frame.open - previous.open)).toBeLessThan(.18);
        expect(Math.abs(frame.gaze - previous.gaze)).toBeLessThan(.03);
        previous = frame;
    }
    expect(highest).toBeGreaterThan(0);
});
