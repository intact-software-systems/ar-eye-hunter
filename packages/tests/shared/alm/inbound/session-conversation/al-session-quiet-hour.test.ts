import { describe, expect, it } from 'vitest';

import '../../../../setup-browser-indexeddb.ts';
import { createHold, createHoldingPage } from './holding-pages.ts';
import { admit, admitInOrder, createNoticePage, runUntil, setPageTime, useNoticePageClock } from './notice-pages.ts';
import { STORAGES } from './session-look-pages.ts';

/** How long a page keeps a track after its last copy, as in a browser. */
const HOUR_MS = 60 * 60_000;

useNoticePageClock();

describe('a session an hour after its last copy arrived', () => {
    it.each(STORAGES)('on %s, keeps a gap that opened 2 s before the hour, and the copy held above it', async (storage) => {
        const { page, heard } = createNoticePage(`quiet-hour-gap-${storage}`, storage, { orderingTrackTtlMs: HOUR_MS });
        await admit(page, { seq: 1, priorSeq: 0 });
        await runUntil(page, 80_000, 10_000);
        setPageTime(page, HOUR_MS - 2_000);
        await admit(page, { seq: 3, priorSeq: 2 });
        await runUntil(page, HOUR_MS + 2_000);
        await admit(page, { seq: 2, priorSeq: 1 });
        await runUntil(page, HOUR_MS + 3_000);
        expect(heard).toEqual([1, 2, 3]);
    });

    it.each(STORAGES)('on %s, keeps the position while a longer-lived copy waits for an app that takes nothing', async (storage) => {
        const notices = createNoticePage(`quiet-hour-held-${storage}`, storage, { orderingTrackTtlMs: HOUR_MS });
        const { page, heard } = notices;
        await admit(page, { seq: 1, priorSeq: 0 });
        await runUntil(page, 0);
        notices.listening = false;
        await admit(page, { seq: 3, priorSeq: 2, ttlMs: 2 * HOUR_MS });
        await runUntil(page, 80_000, 10_000);
        setPageTime(page, HOUR_MS + 5_000);
        notices.listening = true;
        await runUntil(page, HOUR_MS + 8_000);
        expect(heard).toEqual([1, 'gave-up 2-2', 3]);
    });

    // The delivery progress is a row of its own: were it to outlive the position, the new 1 and 2 would count as delivered.
    it.each(STORAGES)('on %s, takes the sender\'s new start after the hour though the last delivery ended 20 s after its copy came', async (storage) => {
        const hold = createHold(2);
        const { page, heard } = createHoldingPage(`quiet-hour-late-end-${storage}`, storage, hold, { orderingTrackTtlMs: HOUR_MS });
        await admitInOrder(page, 1, 2);
        await runUntil(page, 20_000);
        hold.end();
        await runUntil(page, 80_000, 10_000);
        setPageTime(page, HOUR_MS + 5_000);
        await admitInOrder(page, 1, 3);
        await runUntil(page, HOUR_MS + 6_000);
        hold.end();
        await runUntil(page, HOUR_MS + 8_000);
        expect(heard).toEqual([1, 2, 'handled 2', 1, 2, 'handled 2', 3]);
    });
});
