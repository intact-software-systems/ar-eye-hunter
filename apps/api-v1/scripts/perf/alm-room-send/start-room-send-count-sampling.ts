import type { RoomSendCellCountSample } from './room-send-cell-observations.ts';
import type { RoomSendClock } from './room-send-clock.ts';

export interface RoomSendCountSamplingInput {
    readonly clock: RoomSendClock;
    readonly intervalMs: number;
    /** Reads the count in memory; it neither waits nor throws. */
    readonly readCount: () => number;
    /** The sampling stops itself the first time its timer fires and this no longer holds. */
    readonly isSampling: () => boolean;
}

export interface RoomSendCountSampling {
    /** Every reading so far, in the order read, the one at the start first. */
    getSamples(): readonly RoomSendCellCountSample[];
}

/**
 * Reads a count at once, then sleeps `intervalMs` through the clock and reads it again, as long as sampling lasts. A
 * reading is taken when the timer fires, so on a busy loop two readings are more than `intervalMs` apart, never less.
 * Nothing waits for the sampling: it ends at the first tick after `isSampling` turned false, without reading.
 */
export function startRoomSendCountSampling(input: RoomSendCountSamplingInput): RoomSendCountSampling {
    const { clock, intervalMs, readCount, isSampling } = input;
    const samples: RoomSendCellCountSample[] = [{ atMs: clock.nowMs(), count: readCount() }];
    void (async () => {
        await clock.sleep(intervalMs);
        while (isSampling()) {
            samples.push({ atMs: clock.nowMs(), count: readCount() });
            await clock.sleep(intervalMs);
        }
    })();
    return { getSamples: () => [...samples] };
}
