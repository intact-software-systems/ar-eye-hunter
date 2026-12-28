import { expect, it } from 'vitest';

import { replyPose } from '../../../../apps/fjordfall/src/drawing/wake/reply-pose.ts';
import { restPose } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';

it('answers the requested side immediately and settles back onto the current motion', () => {
    const lifted = { ...restPose, translation: [0, 2, 0] as const };
    const left = replyPose(lifted, { side: -1, travel: 2 }, .1);
    const right = replyPose(lifted, { side: 1, travel: 2 }, .1);
    expect(right.translation[0]).toBeGreaterThan(0);
    expect(left.translation[0]).toBe(-right.translation[0]);
    expect(left.rotation[1]).toBeLessThan(0);
    expect(right.rotation[1]).toBe(-left.rotation[1]);
    expect(right.translation[1]).toBe(2);
    expect(replyPose(lifted, { side: 1, travel: 2 }, 1)).toEqual(lifted);
    expect(replyPose(lifted, { side: -1, travel: 2 }, 5)).toEqual(lifted);
});
