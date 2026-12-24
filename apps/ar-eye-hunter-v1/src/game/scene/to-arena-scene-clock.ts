import type { ArenaPageClock } from '../arena-page-clock.ts';
import type { ArenaSceneClock } from './arena-scene-contracts.ts';

interface ToArenaSceneClockInput extends Pick<ArenaSceneClock, 'compareDeadline'> {
    readonly page: ArenaPageClock;
    readonly roomId: string | undefined;
}

/**
 * A room's scene plays on the match clock. A page has a room only once it is connected, so that clock has read the
 * server before the scene asks it. The preview before a room has no match and outlives the connect, whose first server
 * reading can move the match clock by the whole error of the device's date, so it counts on from its own start.
 */
export function toArenaSceneClock({ page, roomId, compareDeadline }: ToArenaSceneClockInput): ArenaSceneClock {
    const { nowMatchEpochMs, nowMonotonicMs } = page;
    if (roomId !== undefined) {
        return { nowEpochMs: nowMatchEpochMs, nowMonotonicMs, compareDeadline };
    }
    const startOffsetMs = page.nowDeviceEpochMs() - nowMonotonicMs();
    return { nowEpochMs: () => Math.floor(startOffsetMs + nowMonotonicMs()), nowMonotonicMs, compareDeadline };
}
