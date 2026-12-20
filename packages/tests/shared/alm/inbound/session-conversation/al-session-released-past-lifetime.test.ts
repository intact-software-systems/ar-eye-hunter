import { describe, expect, it } from 'vitest';

import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { AL_INBOUND_WORK_LEASE_MS } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { isALSessionConversation } from '@shared/alm/inbound/session-conversation/al-session-conversation.ts';

import '../../../../setup-browser-indexeddb.ts';
import type { InboundTestRuntime } from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';
import { createHold, createHoldingPage, runTabsUntil } from './holding-pages.ts';
import { admit, createNoticePage, runUntil, setPageTime, useNoticePageClock } from './notice-pages.ts';
import { STORAGES, T0 } from './session-look-pages.ts';

useNoticePageClock();

/**
 * When each row that keeps the copy at `seq` ends, after `T0`: its slot, its owner row, the progress and the record.
 */
interface CopyRowEnds {
    readonly slotMs: number | undefined;
    readonly ownerMs: number | undefined;
    readonly progressMs: number | undefined;
    readonly recordMs: number | undefined;
}

async function readCopyRowEnds(page: InboundTestRuntime, seq: number): Promise<CopyRowEnds> {
    const msg = session({ orderingKey: 'chat', seq, priorSeq: seq - 1 });
    const read = await page.stores.admissionStore.readOrderingTrack({
        trackKey: toALOrderingTrackKey(msg)!,
        orderingObserver: 'addressed',
        message: { senderId: msg.id.senderId, msgId: msg.id.msgId },
        nowMs: Date.now()
    });
    const ordering = read.observations.ordering;
    const slot = ordering?.buffered.find((each) => each.seq === seq);
    const record = isALSessionConversation(ordering?.snapshot) ? ordering.snapshot : undefined;
    const progress = read.observations.deliveryProgress?.value;
    return {
        slotMs: slot?.delivery === undefined ? undefined : slot.delivery.untilMs - T0,
        ownerMs: slot === undefined ? undefined : slot.ownerRetainUntilMs - T0,
        progressMs: progress === undefined ? undefined : progress.expireAtTimestamp - T0,
        recordMs: record?.arrived.find((each) => each.seq === seq)?.deliverableUntilMs
    };
}

function toRowEndsAt(endMs: number): CopyRowEnds {
    return { slotMs: endMs, ownerMs: endMs, progressMs: expect.any(Number), recordMs: T0 + endMs };
}

describe('a session whose app holds a copy past its lifetime that waited in a gap before it was released', () => {
    // Ruled 2026-12-18: a session keeps an ordered copy's rows one claim past its lifetime. 2 arrives first and waits
    // for 1; its lifetime ends at 5 s. 1 arrives at 3.75 s and releases it; the claim on 2 then runs to 13.75 s.
    it.each(STORAGES)('on %s, keeps every row of 2 for its lifetime and a claim, and completes the late return', async (storage) => {
        const hold = createHold(2);
        const notices = createHoldingPage(`released-admitted-${storage}`, storage, hold);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 5_000 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 3_750);
        expect(hold.claimedAtMs()).toBe(3_750);
        const ends = await readCopyRowEnds(notices.page, 2);
        expect(ends).toEqual(toRowEndsAt(5_000 + AL_INBOUND_WORK_LEASE_MS));
        expect(ends.progressMs).toBeGreaterThanOrEqual(5_000 + AL_INBOUND_WORK_LEASE_MS);
        await runUntil(notices.page, 7_750);
        expect(notices.heard).toEqual([1, 2]);
        hold.end();
        await runUntil(notices.page, 8_250);
        expect(notices.heard).toEqual([1, 2, 'handled 2', 3]);
        await runUntil(notices.page, 20_000, 1_000);

        expect(notices.heard).toEqual([1, 2, 'handled 2', 3]);
    });

    it.each(STORAGES)('on %s, has another tab tell nothing of 2 and hand 3 to no one while the claim runs', async (storage) => {
        const hold = createHold(2);
        const holding = createHoldingPage(`released-admitted-two-tabs-${storage}`, storage, hold);
        await admit(holding.page, { seq: 2, priorSeq: 1, ttlMs: 5_000 });
        await runUntil(holding.page, 0);
        setPageTime(holding.page, 3_750);
        await admit(holding.page, { seq: 1, priorSeq: 0 });
        await admit(holding.page, { seq: 3, priorSeq: 2 });
        await runUntil(holding.page, 3_750);
        expect(hold.claimedAtMs()).toBe(3_750);
        const other = createNoticePage(`released-admitted-two-tabs-other-${storage}`, storage, { tabOf: holding });
        await runTabsUntil([other.page, holding.page], 13_000);
        expect(holding.heard).toEqual([1, 2]);
        hold.end();
        await runTabsUntil([other.page, holding.page], 13_500);

        expect(holding.heard).toEqual([1, 2, 'handled 2', 3]);
    });
});

describe('a session whose app holds a copy past its lifetime that a look released by skipping the gap below it', () => {
    // 1 never comes; the look gives up on it at 7 s, tells the start and releases 2, whose lifetime ends at 8 s. The
    // claim on 2 runs to 17 s.
    it.each(STORAGES)('on %s, keeps every row of 2 for its lifetime and a claim, and completes the late return', async (storage) => {
        const hold = createHold(2);
        const notices = createHoldingPage(`released-skipped-${storage}`, storage, hold);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 8_000 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 7_000);
        expect(hold.claimedAtMs()).toBe(7_000);
        const ends = await readCopyRowEnds(notices.page, 2);
        expect(ends).toEqual(toRowEndsAt(8_000 + AL_INBOUND_WORK_LEASE_MS));
        expect(ends.progressMs).toBeGreaterThanOrEqual(8_000 + AL_INBOUND_WORK_LEASE_MS);
        await runUntil(notices.page, 11_000);
        expect(notices.heard).toEqual(['started-here 1-1', 2]);
        hold.end();
        await runUntil(notices.page, 11_500);
        expect(notices.heard).toEqual(['started-here 1-1', 2, 'handled 2', 3]);
        await runUntil(notices.page, 25_000, 1_000);

        expect(notices.heard).toEqual(['started-here 1-1', 2, 'handled 2', 3]);
    });

    it.each(STORAGES)('on %s, has another tab tell nothing of 2 and hand 3 to no one while the claim runs', async (storage) => {
        const hold = createHold(2);
        const holding = createHoldingPage(`released-skipped-two-tabs-${storage}`, storage, hold);
        await admit(holding.page, { seq: 2, priorSeq: 1, ttlMs: 8_000 });
        await admit(holding.page, { seq: 3, priorSeq: 2 });
        await runUntil(holding.page, 7_000);
        expect(hold.claimedAtMs()).toBe(7_000);
        const other = createNoticePage(`released-skipped-two-tabs-other-${storage}`, storage, { tabOf: holding });
        await runTabsUntil([other.page, holding.page], 16_500);
        expect(holding.heard).toEqual(['started-here 1-1', 2]);
        hold.end();
        await runTabsUntil([other.page, holding.page], 17_000);

        expect(holding.heard).toEqual(['started-here 1-1', 2, 'handled 2', 3]);
    });
});
