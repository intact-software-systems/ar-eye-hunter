import { expect, it } from 'vitest';
import { restPose, type AnimationKey } from '../../../../apps/fjordfall/src/parts/animation.ts';
import { recordMotion } from '../../../../apps/fjordfall/src/parts/record-motion.ts';

it('keeps rest, chronology and final displacement during a long drag', () => {
    let keys: readonly AnimationKey[] = [{ ...restPose, time: 0 }];
    for (let index = 0; index <= 700; index++) {
        keys = recordMotion(keys, { elapsed: index / 10, x: index, y: -index });
        expect(keys.length).toBeLessThanOrEqual(64);
    }
    expect(keys[0]).toEqual({ ...restPose, time: 0 });
    expect(keys.at(-1)).toMatchObject({ time: 60, translation: [64, -64, 0] });
    expect(keys.slice(1).every((key, index) => key.time > keys[index].time)).toBe(true);
});
