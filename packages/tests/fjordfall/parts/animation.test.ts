import { expect, it } from 'vitest';

import { createClip, sampleAnimation, type AnimationClip } from '../../../../apps/fjordfall/src/parts/animation.ts';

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
