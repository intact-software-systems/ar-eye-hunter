import { describe, expect, it } from 'vitest';

import type { Timers } from '@shared/resilience/timers.ts';
import { TimerLagHistory } from '@shared/runtime-health/timer-lag-history.ts';
import { createManualTimers, type ManualTimers } from '../resilience/manual-timers.ts';

/** Fires each scheduled timer late by the next listed lateness, as a blocked event loop would. */
function createLateTimers(timers: ManualTimers, latenessMs: readonly number[]): Timers {
    let next = 0;
    return {
        nowMs: () => timers.nowMs(),
        schedule: (run, delayMs) => {
            const lateByMs = latenessMs[next] ?? 0;
            next += 1;
            return timers.schedule(run, delayMs + lateByMs);
        }
    };
}

describe('timer lag history', () => {
    it('sums the part of each late tick\'s delay that falls inside a window', async () => {
        const timers = createManualTimers(0);
        // Ticks due at 100, 200 and 340 fire at 100, 240 and 640: delays [200, 240] and [340, 640].
        const history = new TimerLagHistory({
            timers: createLateTimers(timers, [0, 40, 300]),
            tickIntervalMs: 100,
            capacity: 8
        });
        history.start(new AbortController().signal);

        await timers.advanceTo(640);

        expect(history.summarizeDurationMs(0, 640)).toBe(340);
        expect(history.summarizeDurationMs(220, 400)).toBe(20 + 60);
        expect(history.summarizeDurationMs(240, 340)).toBe(0);
        history.stop();
    });

    it('states no delay for a window that began before it started or before the oldest late tick it kept', async () => {
        const timers = createManualTimers(0);
        const history = new TimerLagHistory({
            timers: createLateTimers(timers, [10, 10, 10, 10, 10]),
            tickIntervalMs: 100,
            capacity: 2
        });

        expect(history.summarizeDurationMs(0, 10)).toBeUndefined();
        await timers.advanceTo(50);
        history.start(new AbortController().signal);
        expect(history.summarizeDurationMs(40, 60)).toBeUndefined();

        // Late ticks run at 160, 270, 380 and 490; the fourth trims the history to the newest two.
        await timers.advanceTo(490);

        expect(history.summarizeDurationMs(50, 490)).toBeUndefined();
        expect(history.summarizeDurationMs(270, 490)).toBe(20);
        history.stop();
    });

    it('stops ticking on stop or when its signal aborts, and then states no delay', async () => {
        const timers = createManualTimers(0);
        const history = new TimerLagHistory({ timers, tickIntervalMs: 100, capacity: 8 });
        const lifetime = new AbortController();
        history.start(lifetime.signal);
        expect(timers.pendingCount()).toBe(1);

        lifetime.abort();

        expect(timers.pendingCount()).toBe(0);
        expect(history.summarizeDurationMs(0, 0)).toBeUndefined();
        history.start(new AbortController().signal);
        expect(timers.pendingCount()).toBe(1);
        history.stop();
        expect(timers.pendingCount()).toBe(0);
    });

    it('does not start under an aborted signal', () => {
        const timers = createManualTimers(0);
        const history = new TimerLagHistory({ timers, tickIntervalMs: 100, capacity: 8 });
        const lifetime = new AbortController();
        lifetime.abort();

        history.start(lifetime.signal);

        expect(timers.pendingCount()).toBe(0);
    });
});
