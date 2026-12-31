import { describe, expect, it } from 'vitest';

import { computeWsQueueBoxServerRoomWaitMs } from '@shared/services/ws-queue-box-server/scope/compute-ws-queue-box-server-room-wait-ms.ts';

describe('how long a message kept for its room waits until the room is asked again', () => {
    it.each([
        ['at its arrival', 0, 50],
        ['up to 2.5 s', 2_500, 50],
        ['at 9 s', 9_000, 180],
        ['at 30 s, the default lifetime', 30_000, 600],
        ['at 30 minutes, the longest lifetime', 30 * 60_000, 36_000],
        ['after a clock that stepped back', -5_000, 50]
    ])('%s', (_case, waitedMs, waitMs) => {
        expect(computeWsQueueBoxServerRoomWaitMs(waitedMs)).toBe(waitMs);
    });
});
