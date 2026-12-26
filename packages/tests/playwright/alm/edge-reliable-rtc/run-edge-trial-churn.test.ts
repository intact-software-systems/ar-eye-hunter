import { describe, expect, it } from 'vitest';

import { runEdgeTrialChurn } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/run-edge-trial-churn.ts';

/** Players leave and join at once unless `joinTakesMs` says otherwise; `draws` are the seeded sequence. */
async function churn(input: { readonly churnEveryMs: number; readonly endAtMs: number; readonly joinTakesMs: number; }) {
    let nowMs = 0;
    let present = ['a', 'b', 'c', 'd'];
    const draws = [0.99, 0, 0.5];
    const events: string[] = [];
    await runEdgeTrialChurn({
        churnEveryMs: input.churnEveryMs,
        endAtMs: input.endAtMs,
        random: () => draws.shift()!,
        nowMs: () => nowMs,
        waitUntil: async (atMs) => {
            nowMs = Math.max(nowMs, atMs);
        },
        getLeavers: () => present,
        leave: async (leaver) => {
            present = present.filter((stayer) => stayer !== leaver);
            events.push(`${leaver} left at ${nowMs}`);
        },
        join: async () => {
            nowMs += input.joinTakesMs;
            present.push('new');
            events.push(`new joined at ${nowMs}`);
        }
    });
    return { events, endedAtMs: nowMs };
}

describe('the churn of a trial room', () => {
    it('lets a player whom the next draw names leave and another join by turns, and none in the last interval', async () => {
        expect(await churn({ churnEveryMs: 10, endAtMs: 50, joinTakesMs: 0 })).toEqual({
            events: ['d left at 0', 'new joined at 10', 'a left at 20', 'new joined at 30'],
            endedAtMs: 50
        });
    });

    it('counts the next interval from the end of a turn that took longer', async () => {
        expect(await churn({ churnEveryMs: 10, endAtMs: 60, joinTakesMs: 15 })).toEqual({
            events: ['d left at 0', 'new joined at 25', 'a left at 25', 'new joined at 50'],
            endedAtMs: 60
        });
    });

    it('keeps the room as it formed when no interval is given', async () => {
        expect(await churn({ churnEveryMs: 0, endAtMs: 50, joinTakesMs: 0 })).toEqual({ events: [], endedAtMs: 50 });
    });
});
