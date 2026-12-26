import { expect, it, onTestFinished, vi } from 'vitest';

import { TimeSeededCounter } from '../../../../shared/resilience/timing/time-seeded-counter.ts';

function openPageAt(milliseconds: number): TimeSeededCounter {
    const now = vi.spyOn(performance, 'now').mockReturnValue(milliseconds);
    onTestFinished(() => now.mockRestore());
    return new TimeSeededCounter();
}

it('numbers upwards, and a page loaded later starts above what the earlier one used', () => {
    const before = openPageAt(1_000);
    const used = [before.next(), before.next(), before.next()];
    expect(used).toEqual([used[0], used[0] + 1, used[0] + 2]);
    expect(openPageAt(1_001).next()).toBeGreaterThan(used[2]);
});

it('goes on above a number it is told, and never goes back', () => {
    const counter = openPageAt(1_000);
    const first = counter.next();
    counter.raiseTo(first + 500);
    expect(counter.next()).toBe(first + 501);
    counter.raiseTo(first);
    expect(counter.next()).toBe(first + 502);
});
