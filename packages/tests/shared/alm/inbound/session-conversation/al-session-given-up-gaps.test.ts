import { describe, expect, it } from 'vitest';

import '../../../../setup-browser-indexeddb.ts';
import { INBOUND_TEST_SOURCE, runInboundWorkDueNow, type InboundTestRuntime } from '../../inbound-runtime-test-fixture.ts';
import { session, withoutRepair, type SessionCopy } from '../session-copies.ts';
import { admit, createNoticePage, runUntil, setPageTime, useNoticePageClock } from './notice-pages.ts';
import { STORAGES, toNewGapNacks } from './session-look-pages.ts';

// Cases carried from #1185's session tests (D1109), judged by what the app hears and what the page asks of the sender.
useNoticePageClock();

async function admitWithoutRepair(page: InboundTestRuntime, copy: Omit<SessionCopy, 'orderingKey'>): Promise<void> {
    await page.runtime.admitIncomingMessage(withoutRepair(session({ orderingKey: 'chat', ...copy })), INBOUND_TEST_SOURCE);
}

describe('a session whose give-up meets held copies that expired', () => {
    // #1185 H2: the give-up of 2 releases 3, passes 4, which expired while held, and delivers 5.
    it.each(STORAGES)('on %s, tells 2 given up and 4 expired, each in its place', async (storage) => {
        const { page, heard } = createNoticePage(`given-up-expired-held-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2 });
        await admit(page, { seq: 4, priorSeq: 3, ttlMs: 2_000 });
        await admit(page, { seq: 5, priorSeq: 4 });
        await runUntil(page, 12_000);
        await admit(page, { seq: 6, priorSeq: 5 });
        await runUntil(page, 12_500);

        expect(heard).toEqual([1, 'gave-up 2-2', 3, 'held-message-expired 4-4', 5, 6]);
    });

    // #1185 skip-rule: two gaps opened 3 s apart, each given up at its own deadline, an expired copy between them.
    it.each(STORAGES)('on %s, gives each gap up at its own deadline and tells the copy that expired between them', async (storage) => {
        const { page, heard } = createNoticePage(`given-up-two-gaps-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2 });
        await runUntil(page, 3_000);
        await admit(page, { seq: 6, priorSeq: 5, ttlMs: 2_000 });
        await admit(page, { seq: 8, priorSeq: 7 });
        await runUntil(page, 7_500);

        expect(heard).toEqual([1, 'gave-up 2-2', 3]);

        await runUntil(page, 14_000);

        expect(heard).toEqual([1, 'gave-up 2-2', 3, 'gave-up 4-5', 'held-message-expired 6-6', 'gave-up 7-7', 8]);
    });

    // #1185 skip-rule: a held copy that a newer copy of its key replaced, and the replacing copy expiring before the
    // give-up, were told twice there (a stated limit). A sequence is told once here.
    it.each(STORAGES)('on %s, tells a replaced copy once when the copy that replaced it expires before the give-up', async (storage) => {
        const { page, heard } = createNoticePage(`given-up-replacer-expired-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2, supersedenceKey: 'feed' });
        await admit(page, { seq: 4, priorSeq: 3, supersedenceKey: 'feed', ttlMs: 2_000 });
        await admit(page, { seq: 5, priorSeq: 4 });
        await runUntil(page, 12_000);

        expect(heard).toEqual([1, 'gave-up 2-2', 'held-message-replaced 3-3', 'held-message-expired 4-4', 5]);
    });
});

describe('a session whose give-up meets a gap of several sequences or only expired copies', () => {
    // #1185 gap-give-up: one gap of two sequences is told in one notice.
    it.each(STORAGES)('on %s, tells a gap of two sequences in one notice', async (storage) => {
        const { page, heard } = createNoticePage(`given-up-two-sequences-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 4, priorSeq: 3 });
        await runUntil(page, 11_000);

        expect(heard).toEqual([1, 'gave-up 2-3', 4]);
    });

    // #1185 gap-renewal: every copy held behind the gap expired long before the give-up; the gap still ends.
    it.each(STORAGES)('on %s, gives the gap up and tells the held copy expired when it expired early', async (storage) => {
        const { page, heard } = createNoticePage(`given-up-only-expired-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2, ttlMs: 500 });
        await runUntil(page, 12_000);

        expect(heard).toEqual([1, 'gave-up 2-2', 'held-message-expired 3-3']);
    });

    // #1185 gap-give-up: promise 1, "Never wrong": the give-up never hands 3 on while 1 below the gap is still owed.
    it.each(STORAGES)('on %s, delivers nothing past the gap while the copy below it waits for a consumer', async (storage) => {
        const consumers = { first: false };
        const notices = createNoticePage(`given-up-owed-below-${storage}`, storage, {
            consumes: (msg) => msg.ordering?.seq !== 1 || consumers.first
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 12_000);

        expect(notices.heard).toEqual([]);

        consumers.first = true;
        await runUntil(notices.page, 14_000);

        expect(notices.heard).toEqual([1, 'gave-up 2-2', 3]);
    });
});

describe('a session whose start is given up', () => {
    // #1185 skip-rule: the conversation's first copies all expire before the give-up, so no live copy is held behind the
    // missing start; it is told and the later copies are delivered as each arrives (ruled 2026-12-17, "Starts here").
    it.each(STORAGES)('on %s, tells the start and the expired copies, and delivers each later copy as it arrives', async (storage) => {
        const { page, heard } = createNoticePage(`given-up-start-short-lived-${storage}`, storage);
        await admit(page, { seq: 2, priorSeq: 1, ttlMs: 5_000 });
        for (let seq = 3; seq <= 8; seq += 1) {
            await runUntil(page, (seq - 2) * 8_000);
            await admit(page, { seq, priorSeq: seq - 1, ttlMs: 5_000 });
        }
        await runUntil(page, 6 * 8_000 + 1_000);

        expect(heard).toEqual(['started-here 1-1', 'held-message-expired 2-2', 3, 4, 5, 6, 7, 8]);
    });

    // #1185 unrepaired-gap: a start and a gap above it that a copy without repair revealed, given up at their deadlines.
    it.each(STORAGES)('on %s, tells the start, then gives up the gap a copy without repair revealed, asking nothing for it', async (storage) => {
        const { page, heard } = createNoticePage(`given-up-start-and-unrepaired-${storage}`, storage);
        await admit(page, { seq: 3, priorSeq: 2 });
        await admitWithoutRepair(page, { seq: 5, priorSeq: 4 });
        await runUntil(page, 15_000);
        await admit(page, { seq: 6, priorSeq: 5 });
        await runUntil(page, 15_500);

        expect(heard).toEqual(['started-here 1-2', 3, 'gave-up 4-4', 5, 6]);
    });
});

describe('a session whose ordered conversation is sent without repair', () => {
    // Ruled 2026-12-16, "Give up here too": no resend is asked for, and the gap ends at the same 7 to 10.5 s.
    it.each(STORAGES)('on %s, gives up the lost 2 behind 3 and 4 without asking for it', async (storage) => {
        const { page, heard } = createNoticePage(`unrepaired-gave-up-${storage}`, storage);
        await admitWithoutRepair(page, { seq: 1, priorSeq: 0 });
        await admitWithoutRepair(page, { seq: 3, priorSeq: 2 });
        await admitWithoutRepair(page, { seq: 4, priorSeq: 3 });
        await runUntil(page, 6_750);

        expect(heard).toEqual([1]);

        await runUntil(page, 11_000);
        await admitWithoutRepair(page, { seq: 5, priorSeq: 4 });
        await runUntil(page, 11_500);

        expect(heard).toEqual([1, 'gave-up 2-2', 3, 4, 5]);
        expect(toNewGapNacks(page, 0, 0)).toEqual([]);
    });

    // #1185 unrepaired-gap: a second gap opened 4 s later ends at its own deadline, not at the first one's.
    it.each(STORAGES)('on %s, gives up a second gap at its own deadline', async (storage) => {
        const { page, heard } = createNoticePage(`unrepaired-second-gap-${storage}`, storage);
        await admitWithoutRepair(page, { seq: 1, priorSeq: 0 });
        await admitWithoutRepair(page, { seq: 3, priorSeq: 2 });
        await runUntil(page, 4_000);
        await admitWithoutRepair(page, { seq: 5, priorSeq: 4 });
        await runUntil(page, 10_750);

        expect(heard).toEqual([1, 'gave-up 2-2', 3]);

        await runUntil(page, 15_000);

        expect(heard).toEqual([1, 'gave-up 2-2', 3, 'gave-up 4-4', 5]);
        expect(toNewGapNacks(page, 0, 0)).toEqual([]);
    });
});

describe('a page that wakes past a give-up', () => {
    // Ruled 2026-12-17, "Skip at once": time asleep counts, and a page that wakes past the deadline asks nothing more.
    // #1185 told-limits: the repair that comes 1.5 s after the wake is below the position and never delivered.
    it.each(STORAGES)('on %s, skips at once without asking again, and never delivers the late copy', async (storage) => {
        const { page, heard } = createNoticePage(`wakes-past-give-up-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2, ttlMs: 900_000 });
        await runUntil(page, 4_000);
        const asksAsleep = toNewGapNacks(page, 0, 0).length;
        setPageTime(page, 604_000);
        await runInboundWorkDueNow(page);

        expect(heard).toEqual([1, 'gave-up 2-2', 3]);
        expect(toNewGapNacks(page, asksAsleep, 0)).toEqual([]);

        setPageTime(page, 605_500);
        await admit(page, { seq: 2, priorSeq: 1 });
        await runUntil(page, 606_000);

        expect(heard).toEqual([1, 'gave-up 2-2', 3]);
    });
});
