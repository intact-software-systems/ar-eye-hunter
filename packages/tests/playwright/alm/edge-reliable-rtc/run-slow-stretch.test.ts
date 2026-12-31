import { describe, expect, it } from 'vitest';

import { runSlowStretch } from '../../../../../tests/playwright/alm/edge-reliable-rtc/run/run-slow-stretch.ts';

describe('the stretch in which one page runs slower', () => {
    it('slows the page most others rely on, lets one page join half-way, and frees it again', async () => {
        const events: string[] = [];
        let atMs = 1_000;
        const slowPage = await runSlowStretch({
            stretch: { timesSlower: 8, fromMs: 15_000, forMs: 30_000 },
            startedAtMs: 1_000,
            nowMs: () => atMs,
            waitUntil: async (dueAtMs) => {
                atMs = dueAtMs;
            },
            readLinks: async () => ({ p1: ['p2'], p2: ['p1', 'p3'], p3: ['p2'] }),
            slowPage: async (name, timesSlower) => {
                events.push(`${atMs} ${name} x${timesSlower}`);
            },
            join: async () => {
                events.push(`${atMs} join`);
            }
        });

        expect(events).toEqual(['16000 p2 x8', '31000 join', '46000 p2 x1']);
        expect(slowPage).toMatchObject({ name: 'p2', shareOfPairs: 1, slowedAtMs: 16_000, freedAtMs: 46_000 });
    });
});
