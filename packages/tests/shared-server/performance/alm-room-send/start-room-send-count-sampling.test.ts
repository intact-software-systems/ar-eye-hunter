import { describe, expect, it } from 'vitest';

import type { RoomSendClock } from '../../../../../apps/api-v1/scripts/perf/alm-room-send/room-send-clock.ts';
import { startRoomSendCountSampling } from '../../../../../apps/api-v1/scripts/perf/alm-room-send/start-room-send-count-sampling.ts';

/** A clock whose one sleeper wakes when the test fires its timer, as late as the test says. */
interface ManualClock extends RoomSendClock {
    readonly sleptMs: number[];
    /** Wakes the sleeper `overrunMs` after the delay it asked for ran out, and lets it run. */
    fire(overrunMs: number): Promise<void>;
}

function createManualClock(startMs: number): ManualClock {
    let nowMs = startMs;
    let wake: (() => void) | undefined;
    const sleptMs: number[] = [];
    return {
        sleptMs,
        nowMs: () => nowMs,
        nowEpochMs: () => 1_800_000_000_000 + nowMs,
        sleep: (delayMs) => {
            sleptMs.push(delayMs);
            return new Promise((resolve) => {
                wake = resolve;
            });
        },
        fire: async (overrunMs) => {
            nowMs += sleptMs[sleptMs.length - 1] + overrunMs;
            wake?.();
            await Promise.resolve();
            await Promise.resolve();
        }
    };
}

describe('startRoomSendCountSampling', () => {
    it('reads the count at once and then each time its timer fires, while sampling lasts, and nothing after', async () => {
        const clock = createManualClock(500);
        let count = 0;
        let sampling = true;
        const counts = startRoomSendCountSampling({
            clock,
            intervalMs: 1_000,
            readCount: () => count,
            isSampling: () => sampling
        });

        count = 3;
        await clock.fire(0);
        count = 7;
        await clock.fire(20);
        sampling = false;
        count = 9;
        await clock.fire(0);

        expect(counts.getSamples()).toEqual([
            { atMs: 500, count: 0 },
            { atMs: 1_500, count: 3 },
            { atMs: 2_520, count: 7 }
        ]);
        expect(clock.sleptMs).toEqual([1_000, 1_000, 1_000]);
    });

    it('hands out a copy of what it has read, so a reading taken later never changes one handed out before', async () => {
        const clock = createManualClock(0);
        const counts = startRoomSendCountSampling({
            clock,
            intervalMs: 1_000,
            readCount: () => 1,
            isSampling: () => true
        });
        const first = counts.getSamples();

        await clock.fire(0);

        expect(first).toEqual([{ atMs: 0, count: 1 }]);
        expect(counts.getSamples()).toHaveLength(2);
    });
});
