import { describe, expect, it } from 'vitest';

import {
    computeDirectorSendRates,
    type DirectorFrameRecord,
    type DirectorSendRatesCapture,
    type LaneSecondCount
} from '../../../tests/playwright/ar-eye-hunter/compute-director-send-rates.ts';

const WINDOW_START = 10_000;
const WINDOW_END = 12_000;

function frame(
    pageIndex: number,
    atEpochMs: number,
    message: Pick<DirectorFrameRecord, 'carrier' | 'direction' | 'kind' | 'msgId' | 'frameBytes'>
): DirectorFrameRecord {
    return { pageIndex, atEpochMs, ...message };
}

function lane(
    pageIndex: number,
    epochSecond: number,
    counts: Pick<LaneSecondCount, 'lane' | 'channels' | 'frames' | 'bytes'>
): LaneSecondCount {
    return { pageIndex, epochSecond, direction: 'sent', ...counts };
}

/** Three pages, page 0 directs, a two-second window and half a second for late arrivals. */
function createCapture(): DirectorSendRatesCapture {
    return {
        pageCount: 3,
        directorPageIndex: 0,
        windowStartEpochMs: WINDOW_START,
        windowEndEpochMs: WINDOW_END,
        arrivalGraceMs: 500,
        poseLane: 'rtc-game-input',
        frames: [
            frame(0, 9_900, { carrier: 'rtc', direction: 'sent', kind: 'event', msgId: 'e0', frameBytes: 100 }),
            frame(0, 10_100, { carrier: 'rtc', direction: 'sent', kind: 'event', msgId: 'e1', frameBytes: 100 }),
            frame(0, 10_101, { carrier: 'rtc', direction: 'sent', kind: 'event', msgId: 'e1', frameBytes: 100 }),
            frame(0, 10_200, { carrier: 'ws', direction: 'sent', kind: 'event', msgId: 'e2', frameBytes: 120 }),
            frame(0, 11_100, { carrier: 'rtc', direction: 'sent', kind: 'event', msgId: 'e3', frameBytes: 100 }),
            frame(0, 10_050, { carrier: 'ws', direction: 'sent', kind: 'heartbeat', msgId: 'h1', frameBytes: 50 }),
            frame(0, 11_500, { carrier: 'ws', direction: 'sent', kind: 'heartbeat', msgId: 'h2', frameBytes: 50 }),
            frame(0, 11_000, { carrier: 'rtc', direction: 'sent', kind: 'snapshot', msgId: 's1', frameBytes: 300 }),
            frame(0, 9_950, { carrier: 'rtc', direction: 'sent', kind: 'live', msgId: 'l0', frameBytes: 200 }),
            frame(0, 10_000, { carrier: 'rtc', direction: 'sent', kind: 'live', msgId: 'l1', frameBytes: 200 }),
            frame(0, 10_001, { carrier: 'rtc', direction: 'sent', kind: 'live', msgId: 'l1', frameBytes: 200 }),
            frame(0, 10_100, { carrier: 'ws', direction: 'sent', kind: 'live', msgId: 'l2', frameBytes: 240 }),
            frame(0, 11_000, { carrier: 'rtc', direction: 'sent', kind: 'live', msgId: 'l3', frameBytes: 200 }),
            frame(0, 11_900, { carrier: 'rtc', direction: 'sent', kind: 'live', msgId: 'l4', frameBytes: 200 }),
            frame(1, 10_110, { carrier: 'rtc', direction: 'sent', kind: 'event', msgId: 'e1', frameBytes: 100 }),
            frame(1, 9_920, { carrier: 'rtc', direction: 'received', kind: 'event', msgId: 'e0', frameBytes: 100 }),
            frame(1, 10_120, { carrier: 'rtc', direction: 'received', kind: 'event', msgId: 'e1', frameBytes: 100 }),
            frame(1, 10_230, { carrier: 'ws', direction: 'received', kind: 'event', msgId: 'e2', frameBytes: 900 }),
            frame(1, 11_130, { carrier: 'rtc', direction: 'received', kind: 'event', msgId: 'e3', frameBytes: 100 }),
            frame(1, 11_140, { carrier: 'ws', direction: 'received', kind: 'event', msgId: 'e3', frameBytes: 900 }),
            frame(1, 10_070, { carrier: 'ws', direction: 'received', kind: 'heartbeat', msgId: 'h1', frameBytes: 50 }),
            frame(1, 11_520, { carrier: 'ws', direction: 'received', kind: 'heartbeat', msgId: 'h2', frameBytes: 50 }),
            frame(1, 11_010, { carrier: 'rtc', direction: 'received', kind: 'snapshot', msgId: 's1', frameBytes: 300 }),
            frame(1, 9_970, { carrier: 'rtc', direction: 'received', kind: 'live', msgId: 'l0', frameBytes: 200 }),
            frame(1, 10_020, { carrier: 'rtc', direction: 'received', kind: 'live', msgId: 'l1', frameBytes: 200 }),
            frame(1, 10_130, { carrier: 'ws', direction: 'received', kind: 'live', msgId: 'l2', frameBytes: 900 }),
            frame(1, 11_020, { carrier: 'rtc', direction: 'received', kind: 'live', msgId: 'l3', frameBytes: 200 }),
            frame(1, 11_920, { carrier: 'rtc', direction: 'received', kind: 'live', msgId: 'l4', frameBytes: 200 }),
            frame(2, 10_130, { carrier: 'rtc', direction: 'received', kind: 'event', msgId: 'e1', frameBytes: 100 }),
            frame(2, 12_300, { carrier: 'ws', direction: 'received', kind: 'event', msgId: 'e3', frameBytes: 900 }),
            frame(2, 12_600, { carrier: 'ws', direction: 'received', kind: 'event', msgId: 'e2', frameBytes: 900 }),
            frame(2, 10_080, { carrier: 'ws', direction: 'received', kind: 'heartbeat', msgId: 'h1', frameBytes: 50 }),
            frame(2, 10_030, { carrier: 'rtc', direction: 'received', kind: 'live', msgId: 'l1', frameBytes: 200 }),
            frame(2, 12_400, { carrier: 'ws', direction: 'received', kind: 'live', msgId: 'l4', frameBytes: 900 })
        ],
        lanes: [
            lane(0, 10, { lane: 'rtc-game-input', channels: 2, frames: 20, bytes: 2_000 }),
            lane(0, 11, { lane: 'rtc-game-input', channels: 2, frames: 22, bytes: 2_200 }),
            lane(0, 10, { lane: 'rtc-realtime', channels: 2, frames: 10, bytes: 1_000 }),
            lane(0, 11, { lane: 'rtc-realtime', channels: 2, frames: 8, bytes: 800 }),
            // The capture also counts a game lane's frames by envelope kind; those repeat the lane's own count.
            lane(0, 10, { lane: 'rtc-game-input:presence', channels: 2, frames: 20, bytes: 2_000 }),
            lane(0, 11, { lane: 'rtc-game-input:input', channels: 2, frames: 22, bytes: 2_200 }),
            lane(0, 10, { lane: 'ws', channels: 1, frames: 5, bytes: 500 }),
            lane(0, 11, { lane: 'ws', channels: 1, frames: 3, bytes: 300 }),
            lane(0, 12, { lane: 'ws', channels: 1, frames: 9, bytes: 9_000 }),
            lane(1, 10, { lane: 'rtc-game-input', channels: 2, frames: 40, bytes: 4_000 }),
            lane(1, 11, { lane: 'rtc-game-input', channels: 2, frames: 38, bytes: 3_800 }),
            lane(1, 12, { lane: 'rtc-game-input', channels: 2, frames: 20, bytes: 2_000 }),
            { ...lane(1, 10, { lane: 'rtc-game-input', channels: 2, frames: 99, bytes: 9_900 }), direction: 'received' }
        ],
        nacks: [
            { pageIndex: 0, atEpochMs: 10_300, refusedMsgId: 'l2' },
            { pageIndex: 0, atEpochMs: 10_500, refusedMsgId: 'e2' },
            { pageIndex: 0, atEpochMs: 11_200, refusedMsgId: 'unknown' },
            { pageIndex: 0, atEpochMs: 11_300, refusedMsgId: 'h1' },
            { pageIndex: 0, atEpochMs: 12_100, refusedMsgId: 'e3' },
            { pageIndex: 1, atEpochMs: 10_600, refusedMsgId: 'e1' }
        ],
        capacity: [
            {
                atEpochMs: 9_800,
                counts: { wouldRefuse: { sendRate: 5, sendBytes: 0 }, peaks: { deepestDraws: { sendRate: 3 } } }
            },
            {
                atEpochMs: 10_900,
                counts: { wouldRefuse: { sendRate: 9, sendBytes: 0 }, peaks: { deepestDraws: { sendRate: 40 } } }
            },
            {
                atEpochMs: 11_900,
                counts: { wouldRefuse: { sendRate: 20, sendBytes: 1 }, peaks: { deepestDraws: { sendRate: 40 } } }
            },
            {
                atEpochMs: 12_400,
                counts: { wouldRefuse: { sendRate: 30, sendBytes: 1 }, peaks: { deepestDraws: { sendRate: 40 } } }
            }
        ],
        freshness: [
            { pageIndex: 1, atEpochMs: 9_000, fresh: false, heartbeatAgeMs: 20_000 },
            { pageIndex: 1, atEpochMs: 10_500, fresh: true, heartbeatAgeMs: 400 },
            { pageIndex: 1, atEpochMs: 11_500, fresh: false, heartbeatAgeMs: 10_500 },
            { pageIndex: 2, atEpochMs: 10_500, fresh: true, heartbeatAgeMs: undefined }
        ]
    };
}

describe('computeDirectorSendRates', () => {
    it('counts what the director offered inside the window by distinct message id and carrier', () => {
        const figures = computeDirectorSendRates(createCapture());

        expect(figures.windowSeconds).toBe(2);
        // e0 left before the window; e1's two next-hop copies are one message; page 1's forward of e1 is not an offer.
        expect(figures.director.event).toEqual({
            offered: 3,
            onRtc: 2,
            onWs: 1,
            offeredPerSecond: 1.5,
            onRtcPerSecond: 1,
            onWsPerSecond: 0.5,
            series: { offered: [2, 1], onRtc: [1, 1], onWs: [1, 0] }
        });
        expect(figures.director.heartbeat).toMatchObject({ offered: 2, onRtc: 0, onWs: 2 });
        expect(figures.director.snapshot).toMatchObject({ offered: 1, onRtc: 1, onWs: 0 });
        // l0 left before the window; l1's two next-hop copies are one frame.
        expect(figures.director.live).toEqual({
            offered: 4,
            onRtc: 3,
            onWs: 1,
            offeredPerSecond: 2,
            onRtcPerSecond: 1.5,
            onWsPerSecond: 0.5,
            series: { offered: [2, 2], onRtc: [1, 2], onWs: [1, 0] }
        });
    });

    it('counts the director’s own sends of every kind together, by carrier', () => {
        // rtc: e1, e3, s1, l1, l3 and l4; ws: e2, h1, h2 and l2.
        expect(computeDirectorSendRates(createCapture()).directorOwnSends).toEqual({
            offered: 10,
            onRtc: 6,
            onWs: 4,
            offeredPerSecond: 5,
            onRtcPerSecond: 3,
            onWsPerSecond: 2,
            series: { offered: [5, 5], onRtc: [2, 4], onWs: [3, 1] }
        });
    });

    it('counts the overloaded NACKs that reached the director inside the window, and which offers they refused', () => {
        expect(computeDirectorSendRates(createCapture()).overloadedNacks).toEqual({
            total: 4,
            series: [2, 2],
            refusedOffers: { event: 1, snapshot: 0, heartbeat: 1, live: 1 }
        });
    });

    it('reports what each other page received of the offered ids, over each carrier and either', () => {
        const [first, second] = computeDirectorSendRates(createCapture()).receivers;

        expect(first).toMatchObject({
            pageIndex: 1,
            event: { onRtc: 2, onWs: 2, either: 3, share: 1, eitherByOfferSecond: [2, 1] },
            heartbeat: { onRtc: 0, onWs: 2, either: 2, share: 1 },
            snapshot: { onRtc: 1, onWs: 0, either: 1, share: 1 },
            live: { onRtc: 3, onWs: 1, either: 4, share: 1, eitherByOfferSecond: [2, 2] },
            // Window start to h1 is 70 ms, h1 to h2 1,450 ms, h2 to window end 480 ms.
            longestHeartbeatGapMs: 1_450,
            freshness: { samples: 2, staleSamples: 1, maxHeartbeatAgeMs: 10_500 }
        });
        // e3 and l4 arrive inside the grace; e2 arrives after it.
        expect(second).toMatchObject({
            pageIndex: 2,
            event: { onRtc: 1, onWs: 1, either: 2, share: 2 / 3, eitherByOfferSecond: [1, 1] },
            heartbeat: { either: 1, share: 0.5 },
            snapshot: { either: 0, share: 0 },
            live: { onRtc: 1, onWs: 1, either: 2, share: 0.5, eitherByOfferSecond: [1, 1] },
            longestHeartbeatGapMs: 1_920,
            freshness: { samples: 1, staleSamples: 0, maxHeartbeatAgeMs: undefined }
        });
    });

    it('reports each page’s pose-lane frames a second, in total and per data channel', () => {
        expect(computeDirectorSendRates(createCapture()).poseIntents).toEqual([
            { pageIndex: 0, frames: 42, maxChannels: 2, framesPerSecond: 21, framesPerSecondPerChannel: 10.5 },
            { pageIndex: 1, frames: 78, maxChannels: 2, framesPerSecond: 39, framesPerSecondPerChannel: 19.5 },
            { pageIndex: 2, frames: 0, maxChannels: 0, framesPerSecond: 0, framesPerSecondPerChannel: 0 }
        ]);
    });

    it('reports the bytes a second leaving the director on each carrier, a game lane’s frames once', () => {
        expect(computeDirectorSendRates(createCapture()).directorBytesPerSecond).toEqual({
            // rtc: e1 twice, e3, s1, l1 twice, l3 and l4; ws: e2, h1, h2 and l2.
            directorMessages: { rtc: 700, ws: 230 },
            allFrames: { rtc: 3_000, ws: 400 }
        });
    });

    it('differences the server counts between the last samples at or before each window edge', () => {
        expect(computeDirectorSendRates(createCapture()).server).toEqual({
            start: { atEpochMs: 9_800, counts: createCapture().capacity[0]!.counts },
            end: { atEpochMs: 11_900, counts: createCapture().capacity[2]!.counts },
            delta: { wouldRefuse: { sendRate: 15, sendBytes: 1 }, peaks: { deepestDraws: { sendRate: 37 } } },
            changes: [
                { atEpochMs: 10_900, changed: { 'wouldRefuse.sendRate': 4, 'peaks.deepestDraws.sendRate': 37 } },
                { atEpochMs: 11_900, changed: { 'wouldRefuse.sendRate': 11, 'wouldRefuse.sendBytes': 1 } }
            ]
        });
    });

    it('reports no server figures when no sample precedes the window', () => {
        const capture = createCapture();
        const figures = computeDirectorSendRates({
            ...capture,
            capacity: capture.capacity.filter(({ atEpochMs }) => atEpochMs > WINDOW_START)
        });

        expect(figures.server).toBeUndefined();
    });
});
