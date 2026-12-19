import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import '../../../../setup-browser-indexeddb.ts';
import {
    createInboundTestRuntime,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type InboundTestRuntime
} from '../../inbound-runtime-test-fixture.ts';
import { session, withoutRepair, type SessionCopy } from '../session-copies.ts';
import { toToldSkipListener } from '../told-skip-port.ts';
import { admit, createNoticePage, runUntil, setPageTime, useNoticePageClock } from './notice-pages.ts';
import { overrideAdmissionStore, STORAGES, toNewGapNacks, type AdmissionStoreOverrides } from './session-look-pages.ts';

// Cases carried from #1185's session tests (D1109), judged by what the app hears and what the page asks of the sender.
useNoticePageClock();

async function admitWithoutRepair(page: InboundTestRuntime, copy: Omit<SessionCopy, 'orderingKey'>): Promise<void> {
    await page.runtime.admitIncomingMessage(withoutRepair(session({ orderingKey: 'chat', ...copy })), INBOUND_TEST_SOURCE);
}

/** `seq` sent without repair by a sender that recorded nothing for this page: its record names no prior. */
async function admitWithoutPrior(page: InboundTestRuntime, seq: number): Promise<void> {
    const msg = withoutRepair(session({ orderingKey: 'chat', seq, priorSeq: seq - 1 }));
    await page.runtime.admitIncomingMessage({ ...msg, ordering: { orderingKey: 'chat', seq } }, INBOUND_TEST_SOURCE);
}

const REPAIRS = [
    { repair: 'with repair', admitCopy: admit, asks: true },
    { repair: 'without repair', admitCopy: admitWithoutRepair, asks: false }
] as const;

describe('a session whose give-up meets held copies that expired', () => {
    // #1185 H2: the give-up of 2 releases 3, passes 4, which expired while held, and delivers 5. #1185 unrepaired-gap:
    // sent without repair, the same notices, and nothing asked for 2.
    it.each(STORAGES.flatMap((storage) => REPAIRS.map((repair) => ({ storage, ...repair }))))(
        'on $storage, sent $repair, tells 2 given up and 4 expired, each in its place',
        async ({ storage, repair, admitCopy, asks }) => {
            const { page, heard } = createNoticePage(`given-up-expired-held-${storage}-${repair}`, storage);
            await admitCopy(page, { seq: 1, priorSeq: 0 });
            await admitCopy(page, { seq: 3, priorSeq: 2 });
            await admitCopy(page, { seq: 4, priorSeq: 3, ttlMs: 2_000 });
            await admitCopy(page, { seq: 5, priorSeq: 4 });
            await runUntil(page, 12_000, 1_000);
            await admitCopy(page, { seq: 6, priorSeq: 5 });
            await runUntil(page, 12_500);

            expect(heard).toEqual([1, 'gave-up 2-2', 3, 'held-message-expired 4-4', 5, 6]);
            expect(toNewGapNacks(page, 0, 0).length > 0).toBe(asks);
        }
    );

    // #1185 skip-rule: 4's record says 3 was sent to others; only 2 is given up, and nothing is told for 3 or 5.
    it.each(STORAGES)('on %s, gives up only 2 below an expired 4 whose record skips 3, and tells nothing for 3', async (storage) => {
        const { page, heard } = createNoticePage(`given-up-expired-for-others-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 4, priorSeq: 2, ttlMs: 2_000 });
        await admit(page, { seq: 6, priorSeq: 4 });
        await runUntil(page, 12_000, 1_000);
        await admit(page, { seq: 7, priorSeq: 6 });
        await runUntil(page, 12_500);

        expect(heard).toEqual([1, 'gave-up 2-2', 'held-message-expired 4-4', 6, 7]);
    });

    // #1185 skip-rule: 2 expires before the app listens, and the gaps on both sides of the expired 4 are given up.
    it.each(STORAGES)('on %s, tells 2 expired untaken and gives up the gaps on both sides of the expired 4', async (storage) => {
        const notices = createNoticePage(`given-up-around-expired-${storage}`, storage);
        notices.listening = false;
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_000 });
        await admit(notices.page, { seq: 4, priorSeq: 3, ttlMs: 2_000 });
        await admit(notices.page, { seq: 6, priorSeq: 5 });
        await runUntil(notices.page, 1_250);
        notices.listening = true;
        await runUntil(notices.page, 12_000, 1_000);

        expect(notices.heard).toEqual([
            1,
            'held-message-expired 2-2',
            'gave-up 3-3',
            'held-message-expired 4-4',
            'gave-up 5-5',
            6
        ]);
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
        await runUntil(page, 12_000, 1_000);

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
        await runUntil(page, 12_000, 1_000);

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
            await runUntil(page, (seq - 2) * 8_000, 1_000);
            await admit(page, { seq, priorSeq: seq - 1, ttlMs: 5_000 });
        }
        await runUntil(page, 6 * 8_000 + 1_000, 1_000);

        expect(heard).toEqual(['started-here 1-1', 'held-message-expired 2-2', 3, 4, 5, 6, 7, 8]);
    });

    // #1185 unrepaired-gap: a start and a gap above it that a copy without repair revealed, given up at their deadlines.
    it.each(STORAGES)('on %s, tells the start, then gives up the gap a copy without repair revealed, asking nothing for it', async (storage) => {
        const { page, heard } = createNoticePage(`given-up-start-and-unrepaired-${storage}`, storage);
        await admit(page, { seq: 3, priorSeq: 2 });
        await admitWithoutRepair(page, { seq: 5, priorSeq: 4 });
        await runUntil(page, 15_000, 1_000);
        await admit(page, { seq: 6, priorSeq: 5 });
        await runUntil(page, 15_500);

        expect(heard).toEqual(['started-here 1-2', 3, 'gave-up 4-4', 5, 6]);
    });

    // #1185 skip-rule: the start, the expired 3 and the gap at 4 end in one give-up, each told in its place.
    it.each(STORAGES)('on %s, tells the start, the copy that expired above it and the gap above that', async (storage) => {
        const { page, heard } = createNoticePage(`given-up-start-expired-gap-${storage}`, storage);
        await admit(page, { seq: 3, priorSeq: 2, ttlMs: 2_000 });
        await admit(page, { seq: 5, priorSeq: 4 });
        await runUntil(page, 12_000, 1_000);

        expect(heard).toEqual(['started-here 1-2', 'held-message-expired 3-3', 'gave-up 4-4', 5]);
    });
});

describe('a session whose start and a higher gap are given up together', () => {
    // #1185 gap-give-up: ruled 2026-12-17, "Starts here, at 41": the start is told as such, not given up; neither gap
    // asks past its third request.
    it.each(STORAGES)('on %s, tells the start, then gives up the gap above it, asking nothing more', async (storage) => {
        const { page, heard } = createNoticePage(`given-up-start-and-higher-${storage}`, storage);
        await admit(page, { seq: 2, priorSeq: 1 });
        await admit(page, { seq: 3, priorSeq: 2 });
        await admit(page, { seq: 5, priorSeq: 4 });
        await runUntil(page, 12_000, 500);

        expect(heard).toEqual(['started-here 1-1', 2, 3, 'gave-up 4-4', 5]);
        expect(new Set(toNewGapNacks(page, 0, 0).map((ask) => ask.number))).toEqual(new Set([1, 2, 3]));
    });
});

describe('a session whose give-up releases a copy its page refuses', () => {
    // #1185 gap-timers: 3 is refused at its release after 2's give-up, not held until it expires.
    it.each(STORAGES)('on %s, tells 2 given up and 3 refused, then delivers 4', async (storage) => {
        const refusing = { seq: 0 };
        const { page, heard } = createNoticePage(`given-up-refused-${storage}`, storage, {
            plan: (plan, msg) =>
                msg.ordering?.seq === refusing.seq
                    ? { ...plan, dropReason: 'membership-fenced: left the room', dropReasonCode: 'membership-fenced' }
                    : plan
        });
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2, ttlMs: 20_000 });
        refusing.seq = 3;
        await runUntil(page, 8_000, 1_000);
        await admit(page, { seq: 4, priorSeq: 3 });
        await runUntil(page, 8_500);

        expect(heard).toEqual([1, 'gave-up 2-2', 'held-message-refused 3-3', 4]);
    });
});

describe('a session whose start was revealed by a copy that expired', () => {
    // #1185 gap-timers: the start's gap asks on at its own times after 2 expired, and the repair is delivered.
    it.each(STORAGES)('on %s, asks again for 1 at 1 s and delivers it, telling 2 expired', async (storage) => {
        const { page, heard } = createNoticePage(`start-revealed-expired-${storage}`, storage);
        await admit(page, { seq: 2, priorSeq: 1, ttlMs: 800 });
        await runUntil(page, 1_000);
        await admit(page, { seq: 1, priorSeq: 0 });
        await runUntil(page, 1_500);

        expect(toNewGapNacks(page, 0, 0).map((ask) => ask.number)).toEqual([1, 2]);
        expect(heard).toEqual([1, 'held-message-expired 2-2']);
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

        await runUntil(page, 15_000, 1_000);

        expect(heard).toEqual([1, 'gave-up 2-2', 3, 'gave-up 4-4', 5]);
        expect(toNewGapNacks(page, 0, 0)).toEqual([]);
    });

    // #1185 unrepaired-gap: a copy without repair owes no start, so the page enters at 2 and tells the start at once.
    it.each(STORAGES)('on %s, enters at its first copy and gives up the gap after it', async (storage) => {
        const { page, heard } = createNoticePage(`unrepaired-entered-${storage}`, storage);
        await admitWithoutRepair(page, { seq: 2, priorSeq: 1 });
        await admitWithoutRepair(page, { seq: 4, priorSeq: 3 });
        await runUntil(page, 8_000, 1_000);
        await admitWithoutRepair(page, { seq: 5, priorSeq: 4 });
        await runUntil(page, 8_500);

        expect(heard).toEqual(['started-here 1-1', 2, 'gave-up 3-3', 4, 5]);
        expect(toNewGapNacks(page, 0, 0)).toEqual([]);
    });

    // #1185 unrepaired-gap: a sender that recorded nothing for this page names no prior; the gap runs to the copy's own.
    it.each(STORAGES)('on %s, gives up a gap revealed by copies whose record names no prior', async (storage) => {
        const { page, heard } = createNoticePage(`unrepaired-no-prior-${storage}`, storage);
        await admitWithoutRepair(page, { seq: 1, priorSeq: 0 });
        await admitWithoutPrior(page, 3);
        await admitWithoutPrior(page, 4);
        await runUntil(page, 8_000, 1_000);

        expect(heard).toEqual([1, 'gave-up 2-2', 3, 4]);
        expect(toNewGapNacks(page, 0, 0)).toEqual([]);
    });
});

describe('a page that wakes past a give-up', () => {
    // Ruled 2026-12-17, "Skip at once": time asleep counts, and a page that wakes past the deadline asks nothing more.
    // #1185 told-limits: the repair that comes 1.5 s after the wake is below the position and never delivered. The page
    // sleeps before its first renewal, so the gap still holds ask times that passed while it slept; the asks it commits
    // are sent by the effect work after the look, so they are read once the page has run on. An ask row ends at its gap's
    // give-up, so an ask committed past it is never sent: the asks the look commits are read too.
    it.each(STORAGES)('on %s, skips at once without asking again, and never delivers the late copy', async (storage) => {
        const committed = createCommittedAsks();
        const { page, heard } = createNoticePage(`wakes-past-give-up-${storage}`, storage, { overrides: committed.overrides });
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2, ttlMs: 900_000 });
        await runUntil(page, 500);
        const asksBeforeSleep = toNewGapNacks(page, 0, 0).length;
        const committedBeforeSleep = committed.effectIds.length;
        setPageTime(page, 604_000);
        await runInboundWorkDueNow(page);

        expect(heard).toEqual([1, 'gave-up 2-2', 3]);

        setPageTime(page, 605_500);
        await admit(page, { seq: 2, priorSeq: 1 });
        await runUntil(page, 606_000);

        expect(heard).toEqual([1, 'gave-up 2-2', 3]);
        expect(asksBeforeSleep).toBe(1);
        expect(toNewGapNacks(page, asksBeforeSleep, 0)).toEqual([]);
        expect(committed.effectIds.slice(committedBeforeSleep)).toEqual([]);
    });
});

describe('a session whose app has no consumer for an in-order copy until it expires', () => {
    // #1185 skip-rule: 3 is held behind the untaken 2 already; 2 is told expired in its place, and 3 and 4 follow.
    it.each(STORAGES)('on %s, tells it expired and delivers the copy held behind it', async (storage) => {
        const notices = createNoticePage(`untaken-expired-${storage}`, storage, {
            consumes: (msg) => msg.ordering?.seq !== 2
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 2_000 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 3_000);
        await admit(notices.page, { seq: 4, priorSeq: 3 });
        await runUntil(notices.page, 4_000);

        expect(notices.heard).toEqual([1, 'held-message-expired 2-2', 3, 4]);
    });
});

describe('a session whose app has no consumer for the copy held behind a gap', () => {
    // Plan slice 2, task 5: "an app that is not listening postpones a skip; neither can end the wait for good".
    it.each(STORAGES)('on %s, postpones the give-up until the app takes the held copy, then tells and delivers it', async (storage) => {
        const consumers = { third: false };
        const notices = createNoticePage(`no-consumer-held-${storage}`, storage, {
            consumes: (msg) => msg.ordering?.seq !== 3 || consumers.third
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 20_000, 1_000);

        expect(notices.heard).toEqual([1]);

        consumers.third = true;
        await runUntil(notices.page, 22_000);

        expect(notices.heard).toEqual([1, 'gave-up 2-2', 3]);
    });

    // A postponed give-up asks nothing: the gap's asks end at its give-up whether or not it may be skipped. The page
    // sleeps before its first renewal, so it wakes with ask times passed.
    it.each(STORAGES)('on %s, asks nothing once the give-up passed while the skip waits for the app', async (storage) => {
        const consumers = { third: false };
        const committed = createCommittedAsks();
        const notices = createNoticePage(`no-consumer-asks-${storage}`, storage, {
            consumes: (msg) => msg.ordering?.seq !== 3 || consumers.third,
            overrides: committed.overrides
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 500);
        const asksBeforeSleep = toNewGapNacks(notices.page, 0, 0).length;
        const committedBeforeSleep = committed.effectIds.length;
        setPageTime(notices.page, 12_000);
        await runUntil(notices.page, 20_000, 1_000);
        consumers.third = true;
        await runUntil(notices.page, 22_000);

        expect(notices.heard).toEqual([1, 'gave-up 2-2', 3]);
        expect(asksBeforeSleep).toBe(1);
        expect(toNewGapNacks(notices.page, asksBeforeSleep, 0)).toEqual([]);
        expect(committed.effectIds.slice(committedBeforeSleep)).toEqual([]);
    });
});

describe('a session read by both lanes of a page', () => {
    // #1185 gap-timers: only the lane whose copy revealed a gap asks for it; the tab's app hears the give-up once, from
    // whichever lane's look passes it. An ask is sent over its gap's carrier whichever lane commits it, under one row id
    // per number, so the other lane's asks show only in what that lane's looks commit.
    it.each(STORAGES)('on %s, asks only over the carrier that revealed the gap', async (storage) => {
        const { page, heard } = createNoticePage(`both-lanes-${storage}`, storage);
        const committedOverRtc = createCommittedAsks();
        const overRtc = createInboundTestRuntime({
            stores: overrideAdmissionStore(page.stores, committedOverRtc.overrides),
            carrier: 'rtc',
            effectWorkerId: `both-lanes-rtc-${storage}`,
            random: () => 0,
            canDispatchMessage: () => true,
            gateDispatch: async (msg: ALMessage) => {
                heard.push(msg.ordering!.seq!);
            },
            ...toToldSkipListener((skip) => {
                heard.push(`${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`);
            })
        });
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2, ttlMs: 900_000 });
        for (let atMs = 0; atMs <= 12_000; atMs += 250) {
            setPageTime(page, atMs);
            await runInboundWorkDueNow(overRtc);
            await runInboundWorkDueNow(page);
        }

        expect(heard).toEqual([1, 'gave-up 2-2', 3]);
        expect(toNewGapNacks(page, 0, 0).map((ask) => ask.number)).toEqual([1, 2, 3]);
        expect(toNewGapNacks(overRtc, 0, 0)).toEqual([]);
        expect(committedOverRtc.effectIds).toEqual([]);
    });
});

interface CommittedAsks {
    readonly effectIds: string[];
    readonly overrides: AdmissionStoreOverrides;
}

/** The renewed asks a page's looks commit, by their rows' ids, whether or not a row is sent before it ends. */
function createCommittedAsks(): CommittedAsks {
    const effectIds: string[] = [];
    return {
        effectIds,
        overrides: {
            commitConversationStep: async (commit, step) => {
                effectIds.push(
                    ...step.durableEffects.flatMap((effect) => effect.effectId.includes('renewal') ? [effect.effectId] : [])
                );
                return await commit(step);
            }
        }
    };
}
