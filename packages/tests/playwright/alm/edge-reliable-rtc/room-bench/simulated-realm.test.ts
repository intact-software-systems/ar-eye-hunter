import { describe, expect, it } from 'vitest';

import { SimulatedRealm } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/simulated-realm.ts';
import { VirtualClock } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/room-bench/virtual-clock.ts';

describe('the globals of a simulated page', () => {
    it('run a timer whose delay is no number at once, as a browser does, and the others in their order', async () => {
        const clock = new VirtualClock(0);
        const { globals } = new SimulatedRealm('a', clock, 1);
        const setTimeout = globals.setTimeout as (run: () => void, delayMs: number) => void;
        const ran: string[] = [];

        for (const delayMs of [NaN, 10, 5, Infinity]) {
            setTimeout(() => ran.push(`${delayMs}@${clock.nowMs()}`), delayMs);
        }
        await clock.runUntil(100);

        expect(ran).toEqual(['NaN@1', 'Infinity@1', '5@5', '10@10']);
        expect(clock.nowMs()).toBe(100);
    });
});
