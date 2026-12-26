import { describe, expect, it } from 'vitest';

import { computeLoadRatios, type RoomLoad } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/compute-load-ratios.ts';

const TODAY: RoomLoad = { busiestFramesPerSecond: 200, busiestBytesPerSecond: 80_000, serverCopiesPerMessage: 2 };

describe('the load of a way against today\'s', () => {
    it('is a multiple of it, and no number where today carries nothing', () => {
        const other = { busiestFramesPerSecond: 50, busiestBytesPerSecond: 100_000, serverCopiesPerMessage: 0 };

        expect(computeLoadRatios(other, TODAY)).toEqual({
            busiestFramesPerSecond: 0.25,
            busiestBytesPerSecond: 1.25,
            serverCopiesPerMessage: 0
        });
        expect(computeLoadRatios(TODAY, { ...TODAY, serverCopiesPerMessage: 0 }).serverCopiesPerMessage)
            .toBeUndefined();
    });
});
