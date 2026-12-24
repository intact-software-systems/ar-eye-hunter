import { describe, expect, it } from 'vitest';

import { NetworkImpairmentHeldUnits } from '@shared-test/network-impairment/network-impairment-held-units.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import { createManualTimers } from '../../shared/resilience/manual-timers.ts';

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
});
