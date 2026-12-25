import {
    describe,
    expect,
    it
} from 'vitest';

import { SlidingWindowLog } from '@shared/resilience/timing/sliding-window-log.ts';

/** Whether each arrival is the third or later within 1,000 ms. */
function recordAll(arrivalsAtMs: readonly number[]): readonly boolean[] {
    const log = new SlidingWindowLog({ windowMs: 1_000, threshold: 3 });
    return arrivalsAtMs.map((nowMs) => log.recordAt(nowMs));
}

describe('sliding window log', () => {
    it('reaches its threshold at that many arrivals within the window, and at each one after', () => {
        expect(recordAll([0, 500, 999, 1_100])).toEqual([false, false, true, true]);
    });

    it('no longer counts an arrival exactly one window old', () => {
        expect(recordAll([0, 500, 1_000, 1_499])).toEqual([false, false, false, true]);
    });

    it('forgets the arrivals ahead of a clock that stepped back, and counts on from there', () => {
        expect(recordAll([60_000, 60_000, 30_000, 30_001, 30_002])).toEqual([false, false, false, false, true]);
    });
});
