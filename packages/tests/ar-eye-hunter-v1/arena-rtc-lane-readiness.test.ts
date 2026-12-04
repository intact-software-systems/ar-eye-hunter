// @vitest-environment happy-dom
import { ArenaRuntimeTestHarness, mockMatch, mockRallar, waitForState } from './arena-runtime-test-harness.ts';

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('AR Eye RTC lane readiness', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => arena.reset());
    afterEach(() => {
        arena.dispose();
        vi.useRealTimers();
    });

    it('keeps dialing the room\'s lanes after the match starts, so a peer the topology names later is reached', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected' && mockMatch.start.mock.calls.length > 0);
        mockRallar.rtc.waitForRoomLane.mockClear();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(2_500);
        });

        expect(mockRallar.rtc.waitForRoomLane).toHaveBeenCalledWith(
            'arena-1',
            expect.any(String),
            expect.objectContaining({ connect: true })
        );
    });
});
