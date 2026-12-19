import { describe, expect, it } from 'vitest';

import '../../../../setup-browser-indexeddb.ts';
import { createHold, createHoldingPage, readEndedForGood, readLeaseEndMs, runTabsUntil } from './holding-pages.ts';
import { admit, runUntil, setPageTime, useNoticePageClock } from './notice-pages.ts';
import { STORAGES } from './session-look-pages.ts';

useNoticePageClock();

// In each case the lane that handed the copy decides, so it is told unfinished, not `held-message-expired`. Each case
// hands 2 to the app at 3.75 s; its lifetime ends at 5 s, and its rows a claim later, at 15 s.
describe('a session whose app was handed a copy that no later claim may hand on', () => {
    it.each(STORAGES)('on %s, tells it unfinished when its handler failed and the retry is due after the lifetime', async (storage) => {
        const hold = createHold(2);
        const notices = createHoldingPage(`handed-failed-${storage}`, storage, hold);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 4_750);
        hold.end(new Error('The app failed on this message'));
        await runUntil(notices.page, 6_000);

        expect(notices.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3]);
        expect(await readEndedForGood(notices.page)).toEqual([]);
    });

    it.each(STORAGES)('on %s, tells it unfinished when the handler returned after the lifetime and every completion write was lost', async (storage) => {
        const losing = { completions: 0 };
        const hold = createHold(2);
        const notices = createHoldingPage(`handed-lost-${storage}`, storage, hold, {
            overrides: {
                commitDeliveryCompletion: async (commit, completion) => completion.seq === 2 && losing.completions-- > 0 ? 'conflict' : await commit(completion)
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 7_750);
        losing.completions = 3;
        hold.end();
        await runUntil(notices.page, 9_000);

        expect(losing.completions).toBeLessThanOrEqual(0);
        expect(notices.heard).toEqual([1, 2, 'handled 2', 'delivery-unfinished 2-2', 3]);
        expect(await readEndedForGood(notices.page)).toEqual([]);
    });
});

describe('a session whose app returns a copy after its claim ended, before the copy\'s rows end', () => {
    // A tab alone runs no work while its handler runs, so nothing took the row over; the return 300 ms after the claim
    // ended still finds the rows, and completes nothing as delivered: the claim that recorded it is gone.
    it.each(STORAGES)('on %s, with one tab, tells it unfinished and delivers 3', async (storage) => {
        const hold = createHold(2);
        const notices = createHoldingPage(`handed-claim-ended-${storage}`, storage, hold);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 3_750);
        const leaseEndMs = await readLeaseEndMs(notices.page);
        await runTabsUntil([notices.page], leaseEndMs + 300);
        expect(leaseEndMs + 300).toBeLessThan(5_000 + 10_000);
        hold.end();
        await runTabsUntil([notices.page], leaseEndMs + 1_000);

        expect(notices.heard).toEqual([1, 2, 'handled 2', 'delivery-unfinished 2-2', 3]);
        expect(await readEndedForGood(notices.page)).toEqual([]);
    });
});
