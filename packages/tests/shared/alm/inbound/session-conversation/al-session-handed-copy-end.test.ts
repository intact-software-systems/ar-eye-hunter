import { describe, expect, it } from 'vitest';

import { EntityStatus, NEW_AND_RETRY_STATUSES } from '@shared/queuebox/ResourceEntry.ts';

import '../../../../setup-browser-indexeddb.ts';
import { readInboundTestWorkRows } from '../../inbound-runtime-test-fixture.ts';
import { createHold, createHoldingPage, readEndedForGood, readLeaseEndMs, runTabsUntil } from './holding-pages.ts';
import { admit, createNoticePage, runUntil, setPageTime, useNoticePageClock } from './notice-pages.ts';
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

describe('a session whose other tab claims, after the lifetime, a copy this tab handed', () => {
    // Stated; not ruled. This tab's handler fails 2 at once and the tab stops; its retry is due before 2's lifetime ends
    // at 3 s. The other tab claims 2 at 3.25 s, a claim that took over no lapsed one, and its memory holds no copy this
    // tab handed: it tells 2 expired. The attempt count is not read, as it also counts claims that handed nothing.
    it.each(STORAGES)('on %s, tells it expired', async (storage) => {
        const failing = createNoticePage(`handed-other-tab-${storage}`, storage, {
            receive: async (msg) => {
                if (msg.ordering?.seq === 2) {
                    throw new Error('The app failed on this message');
                }
            }
        });
        await admit(failing.page, { seq: 1, priorSeq: 0 });
        await runUntil(failing.page, 0);
        await admit(failing.page, { seq: 2, priorSeq: 1, ttlMs: 3_000 });
        await runUntil(failing.page, 0);
        expect(failing.heard).toEqual([1, 2]);
        const other = createNoticePage(`handed-other-tab-other-${storage}`, storage, { tabOf: failing });
        setPageTime(other.page, 3_250);
        await runTabsUntil([other.page], 6_000);

        expect(failing.heard).toEqual([1, 2, 'held-message-expired 2-2']);
    });
});

describe('a session whose tab, connected again, claims after the lifetime a copy it handed before', () => {
    // As the case above, but the claim at 3.25 s is this same tab's, connected again: its record of what its app was
    // handed outlives the connection, so it tells 2 unfinished.
    it.each(STORAGES)('on %s, tells it unfinished', async (storage) => {
        const failing = createNoticePage(`handed-reconnected-${storage}`, storage, {
            receive: async (msg) => {
                if (msg.ordering?.seq === 2) {
                    throw new Error('The app failed on this message');
                }
            }
        });
        await admit(failing.page, { seq: 1, priorSeq: 0 });
        await runUntil(failing.page, 0);
        await admit(failing.page, { seq: 2, priorSeq: 1, ttlMs: 3_000 });
        await runUntil(failing.page, 0);
        expect(failing.heard).toEqual([1, 2]);
        const reconnected = createNoticePage(`handed-reconnected-again-${storage}`, storage, { connectionOf: failing });
        setPageTime(reconnected.page, 3_250);
        await runTabsUntil([reconnected.page], 6_000);

        expect(failing.heard).toEqual([1, 2, 'delivery-unfinished 2-2']);
    });
});

describe('a session whose copy was reserved and released not ready, and never handed', () => {
    // A release not ready takes its reservation's attempt back, as when a runtime stops before running a claimed row;
    // the claim after 2's lifetime, which took over no lapsed one, tells 2 expired, as never handed.
    it.each(STORAGES)('on %s, tells it expired', async (storage) => {
        const notices = createNoticePage(`never-handed-not-ready-${storage}`, storage);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        notices.listening = false;
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 3_000 });
        const { workQueue } = notices.page.stores;
        const row = (await readInboundTestWorkRows(notices.page.stores)).find((each) =>
            each.payload.kind === 'dispatch-local' && each.entry.status === EntityStatus.NEW
        )!;
        const reserved = await workQueue.reserveEntries({
            typeIds: new Set([row.entry.typeId]),
            statusIds: new Set(NEW_AND_RETRY_STATUSES),
            reservationInput: { maxToReserve: 1, maxAttempts: 10 },
            observedEntries: [row.entry]
        });
        const [claimed] = [...reserved.values()];
        expect(claimed?.dequeueAudit.attempts).toBe(1);
        await workQueue.releaseEntries([{
            entry: claimed!,
            disposition: { status: EntityStatus.RETRY, delayMs: 1, reason: 'not-ready' }
        }]);
        setPageTime(notices.page, 3_250);
        notices.listening = true;
        await runUntil(notices.page, 6_000);

        expect(notices.heard).toEqual([1, 'held-message-expired 2-2']);
    });
});
