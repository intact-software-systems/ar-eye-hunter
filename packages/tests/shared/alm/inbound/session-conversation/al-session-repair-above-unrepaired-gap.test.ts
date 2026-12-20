import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALPeerControlMessage } from '@shared/al-contracts/al-control.ts';

import '../../../../setup-browser-indexeddb.ts';
import {
    createInboundTestRuntime,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type InboundTestRuntime
} from '../../inbound-runtime-test-fixture.ts';
import { session, withoutRepair, type SessionCopy } from '../session-copies.ts';
import { toToldSkipListener } from '../told-skip-port.ts';
import { admit, createNoticePage, runUntil, setPageTime, useNoticePageClock, type NoticePage } from './notice-pages.ts';
import { STORAGES, T0 } from './session-look-pages.ts';

// Ruled 2026-12-19, "Yes, 6 asks for 4": a gap a copy without repair revealed takes the ask of the first copy sent with
// repair that is held above it. Its asks run at the ask times of a gap opened with repair when it opened, those still
// ahead at that arrival, beside the arrival's own gap NACK; its give-up stays where it was. This closes #1185's
// unrepaired-gap:177 and gap-timers:256, where only the copy that revealed a gap decided whether it was asked for.
useNoticePageClock();

/** One gap NACK the page sent for 4: when, its number and the peer it went to. */
interface AskForFourth {
    readonly atMs: number;
    readonly number: number | undefined;
    readonly toPeerId: string;
}

async function admitWithoutRepair(page: InboundTestRuntime, copy: Omit<SessionCopy, 'orderingKey'>): Promise<void> {
    await page.runtime.admitIncomingMessage(withoutRepair(session({ orderingKey: 'chat', ...copy })), INBOUND_TEST_SOURCE);
}

/** The gap NACKs for 4 that `page` sent since the last call, stamped with the page's time now. */
function createAsksForFourth(page: InboundTestRuntime): () => readonly AskForFourth[] {
    const asks: AskForFourth[] = [];
    let seen = 0;
    return () => {
        const sends = page.controlSends.flat();
        const atMs = Date.now() - T0;
        for (const msg of sends.slice(seen)) {
            const control = decodeALPeerControlMessage(msg).right;
            const asksForFourth = control?.type === 'nack' && control.payload.reason === 'gap' &&
                (control.payload.missingRanges ?? []).some((range) => range.from <= 4 && 4 <= range.to);
            if (asksForFourth) {
                asks.push({ atMs, number: control.payload.gapRequestNumber, toPeerId: control.payload.toPeerId });
            }
        }
        seen = sends.length;
        return asks;
    };
}

/** Runs the page's due work now and every 250 ms up to `untilMs`, noting the asks for 4 as they are sent. */
async function runNoting(page: InboundTestRuntime, untilMs: number, note: () => readonly AskForFourth[]): Promise<void> {
    for (let atMs = Date.now() - T0; atMs <= untilMs; atMs += 250) {
        await runUntil(page, atMs);
        note();
    }
}

/**
 * The page's RTC lane over its stores, its stretch the longest a lane may draw (1.5) where the page's WS lane draws the
 * shortest (1), so a copy it admits would ask on other terms than one the WS lane admits.
 */
function createRtcLane(notice: NoticePage, name: string): InboundTestRuntime {
    return createInboundTestRuntime({
        stores: notice.page.stores,
        carrier: 'rtc',
        effectWorkerId: name,
        random: () => 1,
        canDispatchMessage: () => true,
        gateDispatch: async (msg: ALMessage) => {
            notice.heard.push(msg.ordering!.seq!);
        },
        ...toToldSkipListener((skip) => {
            notice.heard.push(`${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`);
        })
    });
}

/** As `runNoting` over both lanes of the page, noting each lane's asks for 4. */
async function runBothNoting(
    lanes: Readonly<{ ws: InboundTestRuntime; rtc: InboundTestRuntime; }>,
    untilMs: number,
    notes: Readonly<{ ws: () => readonly AskForFourth[]; rtc: () => readonly AskForFourth[]; }>
): Promise<void> {
    for (let atMs = Date.now() - T0; atMs <= untilMs; atMs += 250) {
        setPageTime(lanes.ws, atMs);
        await runInboundWorkDueNow(lanes.rtc);
        await runInboundWorkDueNow(lanes.ws);
        notes.ws();
        notes.rtc();
    }
}

async function admitFirstThree(page: InboundTestRuntime): Promise<void> {
    await admit(page, { seq: 1, priorSeq: 0 });
    await admit(page, { seq: 2, priorSeq: 1 });
    await admit(page, { seq: 3, priorSeq: 2 });
}

describe('a gap a copy without repair revealed, with a copy sent with repair held above it', () => {
    it.each(STORAGES)('on %s, asks the sender for 4 at the gap\'s ask times and gives it up at its own give-up', async (storage) => {
        const { page, heard } = createNoticePage(`repair-above-asks-${storage}`, storage);
        const note = createAsksForFourth(page);
        await admitFirstThree(page);
        await admitWithoutRepair(page, { seq: 5, priorSeq: 4 });
        await runNoting(page, 500, note);
        await admit(page, { seq: 6, priorSeq: 5 });
        await runNoting(page, 6_750, note);

        expect(heard).toEqual([1, 2, 3]);

        await runNoting(page, 7_250, note);

        expect(heard).toEqual([1, 2, 3, 'gave-up 4-4', 5, 6]);
        expect(note()).toEqual([
            { atMs: 500, number: 1, toPeerId: INBOUND_TEST_SENDER_PEER_ID },
            { atMs: 1_000, number: 2, toPeerId: INBOUND_TEST_SENDER_PEER_ID },
            { atMs: 3_000, number: 3, toPeerId: INBOUND_TEST_SENDER_PEER_ID }
        ]);
    });

    it.each(STORAGES)('on %s, delivers 4 in order when the sender resends it before the give-up', async (storage) => {
        const { page, heard } = createNoticePage(`repair-above-resent-${storage}`, storage);
        await admitFirstThree(page);
        await admitWithoutRepair(page, { seq: 5, priorSeq: 4 });
        await runUntil(page, 500);
        await admit(page, { seq: 6, priorSeq: 5 });
        await runUntil(page, 1_500, 250);
        await admit(page, { seq: 4, priorSeq: 3 });
        await runUntil(page, 2_000);

        expect(heard).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it.each(STORAGES)('on %s, asks at once and then at the ask times still ahead when the copy arrives after the first', async (storage) => {
        const { page, heard } = createNoticePage(`repair-above-late-${storage}`, storage);
        const note = createAsksForFourth(page);
        await admitFirstThree(page);
        await admitWithoutRepair(page, { seq: 5, priorSeq: 4 });
        await runNoting(page, 2_000, note);
        await admit(page, { seq: 6, priorSeq: 5 });
        await runNoting(page, 7_250, note);

        expect(heard).toEqual([1, 2, 3, 'gave-up 4-4', 5, 6]);
        expect(note()).toEqual([
            { atMs: 2_000, number: 1, toPeerId: INBOUND_TEST_SENDER_PEER_ID },
            { atMs: 3_000, number: 3, toPeerId: INBOUND_TEST_SENDER_PEER_ID }
        ]);
    });

    it.each(STORAGES)('on %s, takes the first copy\'s ask once: a second copy above neither moves nor repeats its asks', async (storage) => {
        const { page, heard } = createNoticePage(`repair-above-second-${storage}`, storage);
        const note = createAsksForFourth(page);
        await admitFirstThree(page);
        await admitWithoutRepair(page, { seq: 5, priorSeq: 4 });
        await runNoting(page, 500, note);
        await admit(page, { seq: 6, priorSeq: 5 });
        await runNoting(page, 1_500, note);
        await admit(page, { seq: 7, priorSeq: 6 });
        await runNoting(page, 7_250, note);

        expect(heard).toEqual([1, 2, 3, 'gave-up 4-4', 5, 6, 7]);
        expect(note().map((ask) => [ask.atMs, ask.number])).toEqual([[500, 1], [1_000, 2], [1_500, 1], [3_000, 3]]);
    });

    it.each(STORAGES)('on %s, keeps the first copy\'s carrier, peer and times when a later copy above comes over another lane', async (storage) => {
        const notice = createNoticePage(`repair-above-other-lane-${storage}`, storage);
        const { page, heard } = notice;
        const rtc = createRtcLane(notice, `repair-above-other-lane-rtc-${storage}`);
        const notes = { ws: createAsksForFourth(page), rtc: createAsksForFourth(rtc) };
        await admitFirstThree(page);
        await admitWithoutRepair(page, { seq: 5, priorSeq: 4 });
        await runBothNoting({ ws: page, rtc }, 500, notes);
        await admit(page, { seq: 6, priorSeq: 5 });
        await runBothNoting({ ws: page, rtc }, 1_500, notes);
        await admit(rtc, { seq: 7, priorSeq: 6 });
        await runBothNoting({ ws: page, rtc }, 7_250, notes);

        expect(heard).toEqual([1, 2, 3, 'gave-up 4-4', 5, 6, 7]);
        expect(notes.ws()).toEqual([
            { atMs: 500, number: 1, toPeerId: INBOUND_TEST_SENDER_PEER_ID },
            { atMs: 1_000, number: 2, toPeerId: INBOUND_TEST_SENDER_PEER_ID },
            { atMs: 1_500, number: 1, toPeerId: INBOUND_TEST_SENDER_PEER_ID },
            { atMs: 3_000, number: 3, toPeerId: INBOUND_TEST_SENDER_PEER_ID }
        ]);
        expect(notes.rtc()).toEqual([]);
    });

    it.each(STORAGES)('on %s, keeps a gap opened with repair on its own terms when a later copy above comes over another lane', async (storage) => {
        const notice = createNoticePage(`repair-opened-other-lane-${storage}`, storage);
        const { page, heard } = notice;
        const rtc = createRtcLane(notice, `repair-opened-other-lane-rtc-${storage}`);
        const notes = { ws: createAsksForFourth(page), rtc: createAsksForFourth(rtc) };
        await admitFirstThree(page);
        await admit(page, { seq: 5, priorSeq: 4 });
        await runBothNoting({ ws: page, rtc }, 1_500, notes);
        await admit(rtc, { seq: 6, priorSeq: 5 });
        await runBothNoting({ ws: page, rtc }, 7_250, notes);

        expect(heard).toEqual([1, 2, 3, 'gave-up 4-4', 5, 6]);
        expect(notes.ws()).toEqual([
            { atMs: 0, number: 1, toPeerId: INBOUND_TEST_SENDER_PEER_ID },
            { atMs: 1_000, number: 2, toPeerId: INBOUND_TEST_SENDER_PEER_ID },
            { atMs: 1_500, number: 1, toPeerId: INBOUND_TEST_SENDER_PEER_ID },
            { atMs: 3_000, number: 3, toPeerId: INBOUND_TEST_SENDER_PEER_ID }
        ]);
        expect(notes.rtc()).toEqual([]);
    });

    it.each(STORAGES)('on %s, asks nothing for a gap already given up when the copy arrives', async (storage) => {
        const { page, heard } = createNoticePage(`repair-above-given-up-${storage}`, storage);
        const note = createAsksForFourth(page);
        await admitFirstThree(page);
        await admitWithoutRepair(page, { seq: 5, priorSeq: 4 });
        await runUntil(page, 7_500, 500);
        setPageTime(page, 7_750);
        await admit(page, { seq: 6, priorSeq: 5 });
        await runNoting(page, 12_000, note);

        expect(heard).toEqual([1, 2, 3, 'gave-up 4-4', 5, 6]);
        expect(note()).toEqual([]);
    });
});
