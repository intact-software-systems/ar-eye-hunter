import { expect, it } from 'vitest';

import { sampleAnimation } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { mechanismClip } from '../../../../apps/fjordfall/src/parts/mechanism-clip.ts';

it('opens a hinge about its chosen axis and holds at the stop', () => {
    const clip = mechanismClip({ kind: 'Hinge', axis: 'z', degrees: 90, backwards: true });
    expect(sampleAnimation(clip, 0).rotation).toEqual([0, 0, 0]);
    expect(sampleAnimation(clip, 0.5).rotation).toEqual([0, 0, -45]);
    expect(sampleAnimation(clip, 30).rotation).toEqual([0, 0, -90]);
});
it('turns a motor at the chosen RPM across repeated revolutions', () => {
    const clip = mechanismClip({ kind: 'Motor', axis: 'x', rpm: 30, backwards: false });
    expect(sampleAnimation(clip, .5).rotation).toEqual([90, 0, 0]);
    expect(sampleAnimation(clip, 6.5).rotation).toEqual([90, 0, 0]);
});
