import { expect, it } from 'vitest';

import {
    createClip,
    sampleAnimation,
    type AnimationClip
} from '../../../../apps/fjordfall/src/parts/animation/animation.ts';

const clip: AnimationClip = {
    name: 'Rotor',
    duration: 2,
    speed: 2,
    loop: false,
    repeat: 2,
    reverse: false,
    keys: [
        { time: 0, translation: [0, 0, 0], rotation: [0, 0, 0], scale: 1 },
        { time: 1, translation: [1, 2, 3], rotation: [0, 180, 0], scale: 2 },
        { time: 2, translation: [2, 4, 6], rotation: [0, 360, 0], scale: 1 }
    ]
};

it('interpolates a complete revolution, position and scale with deterministic replay', () => {
    expect(sampleAnimation(clip, 0.75)).toEqual({ translation: [1.5, 3, 4.5], rotation: [0, 270, 0], scale: 1.5 });
    expect(sampleAnimation(clip, 1)).toMatchObject({ rotation: [0, 0, 0] });
    expect(sampleAnimation(clip, 2)).toMatchObject({ rotation: [0, 360, 0] });
    expect(sampleAnimation({ ...clip, reverse: true }, 0.25)).toEqual(sampleAnimation(clip, 0.75));
    expect(sampleAnimation({ ...clip, loop: true }, 10.75)).toEqual(sampleAnimation(clip, 0.75));
});

it('uses signed travel and the chosen axis for presets', () => {
    expect(sampleAnimation(createClip('Bounce', 'z', -4), 0.5).translation).toEqual([0, 0, -4]);
    expect(sampleAnimation(createClip('Spin', 'x', 4), 0.25).rotation).toEqual([90, 0, 0]);
});

it('snaps a decimal-duration loop at tick 18 while preserving both sides and finite ends', () => {
    const short: AnimationClip = {
        ...clip,
        loop: true,
        duration: 0.1,
        speed: 1,
        repeat: 3,
        keys: [clip.keys[0], { ...clip.keys[0], time: 0.1, translation: [10, 0, 0] }]
    };
    expect(sampleAnimation(short, 18 / 60).translation[0]).toBe(0);
    expect(sampleAnimation(short, 18 / 60 - 0.00001).translation[0]).toBeCloseTo(9.999, 6);
    expect(sampleAnimation(short, 18 / 60 + 0.00001).translation[0]).toBeCloseTo(0.001, 6);
    expect(sampleAnimation({ ...short, loop: false }, 18 / 60).translation[0]).toBe(10);
    expect(sampleAnimation({ ...short, reverse: true }, 18 / 60).translation[0]).toBe(10);
});

it('eases Bob in and out at the top and bottom without the sharp reversal of Bounce', () => {
    const bob = createClip('Bob', 'y', 4);
    expect(bob.loop).toBe(true);
    expect(sampleAnimation(bob, 0).translation).toEqual([0, 0, 0]);
    expect(sampleAnimation(bob, .125).translation[1]).toBeLessThan(1);
    expect(sampleAnimation(bob, .5).translation).toEqual([0, 4, 0]);
    expect(sampleAnimation(bob, .875).translation[1]).toBeCloseTo(sampleAnimation(bob, .125).translation[1]);
    expect(sampleAnimation(bob, 1).translation).toEqual([0, 0, 0]);
    expect(sampleAnimation(createClip('Bounce', 'y', 4), .125).translation[1]).toBe(1);
});
