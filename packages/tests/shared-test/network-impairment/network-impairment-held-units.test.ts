import { describe, expect, it } from 'vitest';

import { NetworkImpairmentHeldUnits } from '@shared-test/network-impairment/network-impairment-held-units.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import { createManualTimers, type ManualTimers } from '../../shared/resilience/manual-timers.ts';

/** The longest delay a native timer keeps; given a longer one, Node runs the timer after one millisecond. */
const MAX_NATIVE_TIMER_DELAY_MS = 2_147_483_647;

interface NativeLikeTimers extends ManualTimers {
    getScheduledCount(): number;
}

/** Manual timers that treat a delay beyond the native bound as Node does. */
function createNativeLikeTimers(startMs: number): NativeLikeTimers {
    const timers = createManualTimers(startMs);
    let scheduledCount = 0;
    return {
        ...timers,
        schedule: (run, delayMs) => {
            scheduledCount += 1;
            return timers.schedule(run, delayMs > MAX_NATIVE_TIMER_DELAY_MS ? 1 : delayMs);
        },
        getScheduledCount: () => scheduledCount
    };
}

describe('network impairment held units', () => {
    it('releases units in the order of their times, and units of one time in the order they were held', async () => {
        const timers = createManualTimers(1000);
        const released: string[] = [];
        const heldUnits = new NetworkImpairmentHeldUnits<string>(timers, (unit) => released.push(unit));

        heldUnits.hold('third', 1030);
        heldUnits.hold('first', 1010);
        heldUnits.hold('second-a', 1020);
        heldUnits.hold('second-b', 1020);
        heldUnits.hold('fourth', 1030);
        await timers.advanceTo(1009.5);
        const releasedBeforeFirst = [...released];
        await timers.advanceTo(1020);
        const releasedBySecond = [...released];
        await timers.advanceTo(1030);

        expect(releasedBeforeFirst).toEqual([]);
        expect(releasedBySecond).toEqual(['first', 'second-a', 'second-b']);
        expect(released).toEqual(['first', 'second-a', 'second-b', 'third', 'fourth']);
        expect(heldUnits.getUnitCount()).toBe(0);
        expect(timers.pendingCount()).toBe(0);
    });

    it('releases a unit already due within the call that holds it, behind the due units held before it', () => {
        const timers = createManualTimers(500);
        const released: string[] = [];
        const heldUnits = new NetworkImpairmentHeldUnits<string>(timers, (unit) => released.push(unit));

        heldUnits.hold('due', 500);
        heldUnits.hold('overdue', 120);
        heldUnits.hold('later', 500.25);

        expect(released).toEqual(['due', 'overdue']);
        expect(heldUnits.getUnitCount()).toBe(1);
        expect(timers.pendingCount()).toBe(1);
    });

    it('holds a unit until its time when its timer runs early', () => {
        let nowMs = 0;
        const armed: (() => void | Promise<void>)[] = [];
        const earlyTimers: Timers = {
            nowMs: () => nowMs,
            schedule: (run) => {
                armed.push(run);
                return () => {};
            }
        };
        const released: string[] = [];
        const heldUnits = new NetworkImpairmentHeldUnits<string>(earlyTimers, (unit) => released.push(unit));

        heldUnits.hold('unit', 20);
        nowMs = 19.4;
        void armed[0]?.();
        const releasedEarly = [...released];
        nowMs = 20;
        void armed[1]?.();

        expect(releasedEarly).toEqual([]);
        expect(released).toEqual(['unit']);
    });

    it('forgets every held unit and its timer when discarded, and holds again afterwards', async () => {
        const timers = createManualTimers(0);
        const released: string[] = [];
        const heldUnits = new NetworkImpairmentHeldUnits<string>(timers, (unit) => released.push(unit));

        heldUnits.hold('forgotten-a', 10);
        heldUnits.hold('forgotten-b', 15);
        heldUnits.discard();
        const pendingAfterDiscard = timers.pendingCount();
        heldUnits.hold('kept', 12);
        await timers.advanceTo(100);

        expect(pendingAfterDiscard).toBe(0);
        expect(released).toEqual(['kept']);
    });

    it('waits out a release time beyond the longest native timer delay without waking every millisecond', async () => {
        const timers = createNativeLikeTimers(0);
        const released: string[] = [];
        const heldUnits = new NetworkImpairmentHeldUnits<string>(timers, (unit) => released.push(unit));
        const releaseAtMs = MAX_NATIVE_TIMER_DELAY_MS + 86_400_000;

        heldUnits.hold('far', releaseAtMs);
        await timers.advanceTo(60_000);
        const scheduledCountInTheFirstMinute = timers.getScheduledCount();
        await timers.advanceTo(releaseAtMs - 1);
        const releasedBeforeItsTime = [...released];
        await timers.advanceTo(releaseAtMs);

        expect(scheduledCountInTheFirstMinute).toBe(1);
        expect(releasedBeforeItsTime).toEqual([]);
        expect(released).toEqual(['far']);
        expect(timers.pendingCount()).toBe(0);
    });

    it('takes a unit held from inside a release in its place, whether the releases began in a hold or in a timer', async () => {
        const timers = createManualTimers(0);
        const released: string[] = [];
        const heldUnits: NetworkImpairmentHeldUnits<string> = new NetworkImpairmentHeldUnits(timers, (unit) => {
            released.push(unit);
            if (unit === 'a') {
                heldUnits.hold('held-in-a-due', 10);
                heldUnits.hold('held-in-a-later', 30);
            }
        });

        heldUnits.hold('a', 10);
        heldUnits.hold('b', 10);
        heldUnits.hold('c', 20);
        await timers.advanceTo(10);
        const releasedAtTen = [...released];
        await timers.advanceTo(30);

        expect(releasedAtTen).toEqual(['a', 'b', 'held-in-a-due']);
        expect(released).toEqual(['a', 'b', 'held-in-a-due', 'c', 'held-in-a-later']);
        expect(timers.pendingCount()).toBe(0);
    });

    it('releases nothing more once a release discards or takes the rest', async () => {
        const timers = createManualTimers(0);
        const released: string[] = [];
        const taken: string[] = [];
        const heldUnits: NetworkImpairmentHeldUnits<string> = new NetworkImpairmentHeldUnits(timers, (unit) => {
            released.push(unit);
            if (unit === 'discards') {
                heldUnits.discard();
            }
            if (unit === 'takes') {
                taken.push(...heldUnits.takeAll());
            }
        });

        heldUnits.hold('discards', 10);
        heldUnits.hold('due-with-it', 10);
        heldUnits.hold('later', 20);
        await timers.advanceTo(20);
        heldUnits.hold('takes', 30);
        heldUnits.hold('due-with-the-taker', 30);
        heldUnits.hold('after-the-taker', 40);
        await timers.advanceTo(50);

        expect(released).toEqual(['discards', 'takes']);
        expect(taken).toEqual(['due-with-the-taker', 'after-the-taker']);
        expect(heldUnits.getUnitCount()).toBe(0);
        expect(timers.pendingCount()).toBe(0);
    });

    it('takes every held unit in the order they were held, whatever their times, and leaves no timer', async () => {
        const timers = createManualTimers(0);
        const released: string[] = [];
        const heldUnits = new NetworkImpairmentHeldUnits<string>(timers, (unit) => released.push(unit));

        heldUnits.hold('first-held', 30);
        heldUnits.hold('second-held', 10);
        heldUnits.hold('third-held', 20);
        const taken = heldUnits.takeAll();
        const pendingAfterTaking = timers.pendingCount();
        heldUnits.hold('kept', 15);
        await timers.advanceTo(100);

        expect(taken).toEqual(['first-held', 'second-held', 'third-held']);
        expect(pendingAfterTaking).toBe(0);
        expect(released).toEqual(['kept']);
    });
});
