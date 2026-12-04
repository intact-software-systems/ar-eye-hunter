import { describe, expect, it } from 'vitest';

import { BoundedDueSchedule } from '@shared/resilience/timing/bounded-due-schedule.ts';

/** An entry whose value is its own key, so a taken entry shows which one it was. */
function entry(key: string, owner: string, dueAtMs: number): BoundedDueSchedule.Entry<string> {
    return { key, owner, dueAtMs, value: key };
}

/** Takes every entry due at `nowMs`, in the order the schedule hands them out. */
function takeAllDue(schedule: BoundedDueSchedule<string>, nowMs: number): readonly string[] {
    const taken: string[] = [];
    for (let next = schedule.takeDue(nowMs); next !== undefined; next = schedule.takeDue(nowMs)) {
        taken.push(next.value);
    }
    return taken;
}

describe('bounded due schedule', () => {
    it('refuses the entry after its capacity and keeps every entry it holds', () => {
        const schedule = new BoundedDueSchedule<string>({ capacity: 3, capacityPerOwner: 3 });

        const results = [
            schedule.schedule(entry('k-1', 'o-1', 100)),
            schedule.schedule(entry('k-2', 'o-2', 100)),
            schedule.schedule(entry('k-3', 'o-3', 100)),
            schedule.schedule(entry('k-4', 'o-4', 100))
        ];

        expect(results).toEqual(['scheduled', 'scheduled', 'scheduled', 'full']);
        expect(takeAllDue(schedule, 100)).toEqual(['k-1', 'k-2', 'k-3']);
    });

    it('refuses the entry after one owner\'s share while another owner still schedules', () => {
        const schedule = new BoundedDueSchedule<string>({ capacity: 4, capacityPerOwner: 2 });

        const results = [
            schedule.schedule(entry('k-1', 'o-1', 100)),
            schedule.schedule(entry('k-2', 'o-1', 100)),
            schedule.schedule(entry('k-3', 'o-1', 100)),
            schedule.schedule(entry('k-4', 'o-2', 100))
        ];

        expect(results).toEqual(['scheduled', 'scheduled', 'owner-full', 'scheduled']);
        expect(takeAllDue(schedule, 100)).toEqual(['k-1', 'k-2', 'k-4']);
    });

    it('takes due entries earliest first, entries due together in the order they were scheduled, and none not yet due', () => {
        const schedule = new BoundedDueSchedule<string>({ capacity: 8, capacityPerOwner: 8 });
        schedule.schedule(entry('late', 'o-1', 300));
        schedule.schedule(entry('tie-first', 'o-1', 200));
        schedule.schedule(entry('early', 'o-1', 100));
        schedule.schedule(entry('tie-second', 'o-1', 200));

        expect(schedule.takeDue(99)).toBeUndefined();
        expect(takeAllDue(schedule, 299)).toEqual(['early', 'tie-first', 'tie-second']);
        expect(takeAllDue(schedule, 300)).toEqual(['late']);
    });

    it('frees the slot of a taken entry and its owner\'s share', () => {
        const schedule = new BoundedDueSchedule<string>({ capacity: 2, capacityPerOwner: 1 });
        schedule.schedule(entry('k-1', 'o-1', 100));
        schedule.schedule(entry('k-2', 'o-2', 100));

        expect(schedule.takeDue(100)?.value).toBe('k-1');
        expect(schedule.schedule(entry('k-3', 'o-1', 200))).toBe('scheduled');
        expect(schedule.schedule(entry('k-4', 'o-3', 200))).toBe('full');
        expect(takeAllDue(schedule, 200)).toEqual(['k-2', 'k-3']);
    });

    it('changes nothing when a key it holds is scheduled again, and says so', () => {
        const schedule = new BoundedDueSchedule<string>({ capacity: 2, capacityPerOwner: 2 });
        schedule.schedule(entry('k-1', 'o-1', 100));

        expect(schedule.schedule({ key: 'k-1', owner: 'o-2', dueAtMs: 50, value: 'replacement' })).toBe('already-scheduled');
        expect(schedule.getNextDueAtMs()).toBe(100);
        expect(schedule.schedule(entry('k-2', 'o-2', 100))).toBe('scheduled');
        expect(takeAllDue(schedule, 100)).toEqual(['k-1', 'k-2']);
    });

    it('removing a scheduled key frees its slot and its owner\'s', () => {
        const schedule = new BoundedDueSchedule<string>({ capacity: 2, capacityPerOwner: 1 });
        schedule.schedule(entry('k-1', 'o-1', 100));
        schedule.schedule(entry('k-2', 'o-2', 100));

        expect(schedule.remove('k-1')).toBe(true);
        expect(schedule.schedule(entry('k-3', 'o-1', 200))).toBe('scheduled');
        expect(takeAllDue(schedule, 200)).toEqual(['k-2', 'k-3']);
    });

    it('taking a key answers its entry and frees its slot and its owner\'s', () => {
        const schedule = new BoundedDueSchedule<string>({ capacity: 2, capacityPerOwner: 1 });
        schedule.schedule(entry('k-1', 'o-1', 100));
        schedule.schedule(entry('k-2', 'o-2', 100));

        expect(schedule.take('k-1')).toEqual(entry('k-1', 'o-1', 100));
        expect(schedule.take('k-1')).toBeUndefined();
        expect(schedule.schedule(entry('k-3', 'o-1', 200))).toBe('scheduled');
        expect(takeAllDue(schedule, 200)).toEqual(['k-2', 'k-3']);
    });

    it('taking an owner answers all its entries and frees their slots, leaving other owners\' entries', () => {
        const schedule = new BoundedDueSchedule<string>({ capacity: 3, capacityPerOwner: 2 });
        schedule.schedule(entry('k-1', 'o-1', 100));
        schedule.schedule(entry('k-2', 'o-2', 150));
        schedule.schedule(entry('k-3', 'o-1', 200));

        expect(schedule.takeOwned('o-1')).toEqual([entry('k-1', 'o-1', 100), entry('k-3', 'o-1', 200)]);
        expect(schedule.takeOwned('o-1')).toEqual([]);
        expect(schedule.schedule(entry('k-4', 'o-1', 300))).toBe('scheduled');
        expect(schedule.schedule(entry('k-5', 'o-1', 300))).toBe('scheduled');
        expect(takeAllDue(schedule, 300)).toEqual(['k-2', 'k-4', 'k-5']);
    });

    it('removing an absent key changes nothing', () => {
        const schedule = new BoundedDueSchedule<string>({ capacity: 2, capacityPerOwner: 2 });
        schedule.schedule(entry('k-1', 'o-1', 300));
        schedule.schedule(entry('k-2', 'o-1', 200));

        expect(schedule.remove('absent')).toBe(false);
        expect(schedule.getNextDueAtMs()).toBe(200);
        expect(schedule.schedule(entry('k-3', 'o-2', 100))).toBe('full');
        expect(takeAllDue(schedule, 300)).toEqual(['k-2', 'k-1']);
    });

    it('reports its next due time, none when empty, and nothing after it is cleared', () => {
        const schedule = new BoundedDueSchedule<string>({ capacity: 2, capacityPerOwner: 2 });
        expect(schedule.getNextDueAtMs()).toBeUndefined();

        schedule.schedule(entry('k-1', 'o-1', 300));
        schedule.schedule(entry('k-2', 'o-1', 200));
        expect(schedule.getNextDueAtMs()).toBe(200);

        schedule.clear();
        expect(schedule.getNextDueAtMs()).toBeUndefined();
        expect(schedule.takeDue(1_000)).toBeUndefined();
        expect([schedule.schedule(entry('k-3', 'o-1', 100)), schedule.schedule(entry('k-4', 'o-1', 100))]).toEqual(['scheduled', 'scheduled']);
    });
});
