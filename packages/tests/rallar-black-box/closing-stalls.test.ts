import { expect, it } from 'vitest';
import { measureClosingStalls } from '../../../apps/rallar-black-box/scripts/postgres-observation/replay-closing-stalls.ts';

it('rejects missing, short, reordered and post-cleanup occupancy and exposes schedule drift', () => {
    const origin = 1000;
    const ends = [7556, 8971, 10504, 12416, 13578, 15312, 17356, 18977, 20076, 21727, 22790, 24191, 25223];
    const events = [1017, 954, 1069, 1862, 1112, 1684, 1406, 1571, 1041, 862, 1013, 657, 218].map((heldMs, i) => ({
        atEpochMs: origin + ends[i] - heldMs + 20,
        heldMs,
        requestedMs: heldMs
    }));
    const measure = (rows: typeof events) => measureClosingStalls(rows, origin, 30000);
    expect(measure(events)).toMatchObject({ completed: 13, maxDriftMs: 20 });
    expect(measure(events.slice(1))).toBeNull();
    expect(measure(events.toReversed())).toBeNull();
    expect(measure([...events.slice(0, -1), { ...events[12], heldMs: 1 }])).toBeNull();
    expect(measureClosingStalls(events, origin, 26243)).toBeNull();
    expect(measureClosingStalls(events, null, 30000)).toBeNull();
});
