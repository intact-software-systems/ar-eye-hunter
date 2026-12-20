import { describe, expect, it, onTestFinished } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';

import '../../../../setup-browser-indexeddb.ts';
import {
    createInboundTestRuntime,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';
import { session, type SessionCopy } from '../session-copies.ts';
import { toToldSkipListener } from '../told-skip-port.ts';
import { createNoticePage, setPageTime, useNoticePageClock, type Heard } from './notice-pages.ts';
import { ENGINE_TEST_TIMEOUT_MS, STORAGES, T0 } from './session-look-pages.ts';

useNoticePageClock();

const RTC_SOURCE: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID };

/** The app's listener, which never settles on the first copy of the `stuck` conversation. */
function toStuckListener(delivered: string[]): (msg: ALMessage) => Promise<void> {
    return async (msg) => {
        delivered.push(msg.ordering === undefined ? msg.id.msgId : `${msg.ordering.orderingKey} ${msg.ordering.seq!}`);
        if (msg.ordering?.orderingKey === 'stuck' && msg.ordering.seq === 1) {
            await new Promise<void>((_, reject) => onTestFinished(() => reject(new Error('The case ended'))));
        }
    };
}

interface RtcLaneInput {
    readonly wsLane: InboundTestRuntime;
    readonly name: string;
    readonly heard: Heard[];
    readonly delivered: string[];
}

/** The page's RTC lane on the page's stores, its app hearing as the WS lane's does. */
function createRtcLane({ wsLane, name, heard, delivered }: RtcLaneInput): InboundTestRuntime {
    const receive = toStuckListener(delivered);
    return createInboundTestRuntime({
        stores: wsLane.stores,
        appHandOvers: wsLane.appHandOvers,
        carrier: 'rtc',
        effectWorkerId: `${name}-rtc`,
        random: () => 0,
        canDispatchMessage: () => true,
        gateDispatch: async (msg: ALMessage) => {
            heard.push(msg.ordering!.seq!);
            await receive(msg);
        },
        ...toToldSkipListener((skip) => {
            heard.push(`${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`);
        })
    });
}

/** Moves the clock to `atMs` after `T0` in half seconds, running both lanes' due work at each. */
async function runLanesUntil(lanes: readonly InboundTestRuntime[], atMs: number): Promise<void> {
    for (let nowMs = Date.now() - T0; nowMs <= atMs; nowMs += 500) {
        setPageTime(lanes[0]!, nowMs);
        for (const lane of lanes) {
            await runInboundWorkDueNow(lane);
        }
    }
}

interface StuckRun {
    readonly delivered: readonly string[];
    readonly told: readonly Heard[];
}

interface StuckPageInput {
    readonly storage: InboundTestStorage;
    /** The lifetime of every copy. */
    readonly ttlMs: number;
    /** When the clock stops, after `T0`. */
    readonly runMs: number;
    /** Absent, the page's RTC lane runs beside the stuck WS lane and is handed copies of its own; `false`, it has none. */
    readonly otherLane?: false;
}

/**
 * The listener never settles on `stuck 1`, over WS. After it the WS lane is handed `stuck 2`, `beside 1` and an
 * unordered copy, then `stuck 3` at 30 s; the RTC lane is handed `other-lane 1`, then `other-lane 2` at 30 s.
 */
async function runStuckPage({ storage, ttlMs, runMs, otherLane }: StuckPageInput): Promise<StuckRun> {
    const delivered: string[] = [];
    const name = `unsettled-listener-${ttlMs}-${otherLane ?? true}-${storage}`;
    const notices = createNoticePage(name, storage, { receive: toStuckListener(delivered) });
    const overRtc = otherLane === false ? undefined : createRtcLane({ wsLane: notices.page, name, heard: notices.heard, delivered });
    const lanes = overRtc === undefined ? [notices.page] : [notices.page, overRtc];
    const copy = (input: Omit<SessionCopy, 'ttlMs'>) => session({ ...input, ttlMs });
    const admitOverWs = async (msg: ALMessage) => await notices.page.runtime.admitIncomingMessage(msg, INBOUND_TEST_SOURCE);
    const admitOverRtc = async (seq: number) =>
        await overRtc?.runtime.admitIncomingMessage(copy({ orderingKey: 'other-lane', seq, priorSeq: seq - 1 }), RTC_SOURCE);
    const { ordering: _, ...unordered } = copy({ orderingKey: 'unordered', seq: 1, priorSeq: 0 });
    await admitOverWs(copy({ orderingKey: 'stuck', seq: 1, priorSeq: 0 }));
    await runLanesUntil(lanes, 500);
    await admitOverWs(copy({ orderingKey: 'stuck', seq: 2, priorSeq: 1 }));
    await admitOverWs(copy({ orderingKey: 'beside', seq: 1, priorSeq: 0 }));
    await admitOverWs(unordered);
    await admitOverRtc(1);
    await runLanesUntil(lanes, 30_000);
    await admitOverWs(copy({ orderingKey: 'stuck', seq: 3, priorSeq: 2 }));
    await admitOverRtc(2);
    await runLanesUntil(lanes, runMs);
    return { delivered, told: notices.heard.filter((each) => typeof each === 'string') };
}

describe('a session whose app listener never settles on one ordered conversation', () => {
    // The limits page's entry on a listener that never settles (ruled 2026-12-20, D1120). A lane hands its claims one
    // at a time, so every copy that lane holds waits, ordered or not; the page's other lane hands on. Nothing is told
    // while the copies' rows last.
    it.each(STORAGES)('on %s, delivers nothing more on its lane and tells no skip, while the other lane delivers', async (storage) => {
        // Every copy lives past the run, which runs past the claim's 60 s hold ceiling. No conversation has a gap, so
        // no give-up applies.
        const run = await runStuckPage({ storage, ttlMs: 600_000, runMs: 90_000 });

        expect(run.delivered).toEqual(['stuck 1', 'other-lane 1', 'other-lane 2']);
        expect(run.told).toEqual([]);
    }, ENGINE_TEST_TIMEOUT_MS);

    it.each(STORAGES)(
        'on %s, delivers nothing more on its lane once the copies\' rows end, and its other lane tells each ordered copy ended',
        async (storage) => {
            // Every copy lives 30 s and its rows 10 s more, so the last, admitted at 30 s, end at 70 s. The RTC lane's look
            // tells each ordered copy of the stuck lane when its rows end, at 40 s, 40.5 s and 70 s: `stuck 1`, which the app
            // holds, unfinished; `stuck 2`, `beside 1` and `stuck 3`, never handed, expired. The unordered copy ends untold,
            // as an unordered copy does.
            const run = await runStuckPage({ storage, ttlMs: 30_000, runMs: 120_000 });

            expect(run.delivered).toEqual(['stuck 1', 'other-lane 1', 'other-lane 2']);
            expect(run.told).toEqual([
                'delivery-unfinished 1-1',
                'held-message-expired 2-2',
                'held-message-expired 1-1',
                'held-message-expired 3-3'
            ]);
        },
        ENGINE_TEST_TIMEOUT_MS
    );

    it.each(STORAGES)('on %s, tells nothing once the copies\' rows end where only the stuck lane runs', async (storage) => {
        const run = await runStuckPage({ storage, ttlMs: 30_000, runMs: 120_000, otherLane: false });

        expect(run.delivered).toEqual(['stuck 1']);
        expect(run.told).toEqual([]);
    }, ENGINE_TEST_TIMEOUT_MS);
});
