import { expect, it } from 'vitest';

import { computeRepeatWaitMs } from '../../../apps/rallar-stage/src/show/compute-repeat-wait-ms.ts';

it('repeats a new state soon, for a follower who is about to subscribe, and then every 15 seconds', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 500].map(computeRepeatWaitMs)).toEqual([
        500,
        1_000,
        2_000,
        4_000,
        8_000,
        15_000,
        15_000,
        15_000
    ]);
});
