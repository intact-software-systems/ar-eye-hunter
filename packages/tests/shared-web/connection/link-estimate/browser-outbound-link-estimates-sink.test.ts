import { afterEach, describe, expect, it, vi } from 'vitest';

import { BrowserOutboundLinkEstimatesSink } from '@shared-web/browser/connection/link-estimate/browser-outbound-link-estimates-sink.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';

const ATTEMPT_ID = toALOutboundEffectId(['send', 'm1', 'immediate', 'initial', 0, 'fingerprint']);
const STAMP = { msgId: 'm1', traceId: 'trace-m1', carrier: 'ws', lane: 'volatile', atMs: 9_000 } as const;
const STARTED: ALDeliverySettlement = { kind: 'attempt-started', ...STAMP, attemptId: ATTEMPT_ID };
const DEFERRED: ALOutboundRuntimeDiagnosticsEvent = {
    kind: 'congestion',
    carrier: 'ws',
    cause: 'backpressured',
    action: 'defer',
    priority: 5,
    msgId: 'm1',
    atMs: 9_000,
    traceId: 'trace-m1',
    corrId: 'm1'
};
const QUEUE_HIGH_WATER: ALOutboundRuntimeDiagnosticsEvent = { kind: 'rtc-queued-bytes-high-water', queuedBytes: 9 };
const SENT: ALDeliverySettlement = {
    kind: 'attempt-settled',
    ...STAMP,
    attemptId: ATTEMPT_ID,
    outcome: 'sent',
    submissionAttempted: true,
    detail: undefined,
    willRetry: false
};
const ACKNOWLEDGED: ALDeliverySettlement = {
    kind: 'acknowledgement',
    ...STAMP,
    mode: 'receiver',
    confirmedHopPeerIds: [],
    unconfirmedHopPeerIds: [],
    expectedRecipientPeerIds: ['peer-a'],
    confirmedRecipientPeerIds: ['peer-a'],
    unconfirmedRecipientPeerIds: [],
    refusedRecipientPeerIds: [],
    outsideAudienceRecipientPeerIds: [],
    complete: true
};

/** What the sinks behind the measurement received: `[port, event]` in the order received. */
type Forwarded = readonly ['diagnostics', ALOutboundRuntimeDiagnosticsEvent] | readonly ['ws' | 'rtc', ALDeliverySettlement];

/** A carrier's sink as code outside the type system would call it: whatever it is given goes on. */
type UncheckedSettlementSink = (stated: object | null) => void;

interface Recorded {
    readonly events: Forwarded[];
    readonly sink: BrowserOutboundLinkEstimatesSink;
}

function createRecordingSink(nowMonotonicMs: () => number): Recorded {
    const events: Forwarded[] = [];
    const sink = new BrowserOutboundLinkEstimatesSink({
        diagnostics: (event) => events.push(['diagnostics', event]),
        settlements: {
            ws: (settlement) => events.push(['ws', settlement]),
            rtc: (settlement) => events.push(['rtc', settlement])
        },
        nowMonotonicMs
    });
    return { events, sink };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('BrowserOutboundLinkEstimatesSink', () => {
    it('reads no sample on any path and no message before any event', () => {
        expect(createRecordingSink(() => 0).sink.readReport()).toMatchObject({
            rtc: { receiptLatency: [], loss: { retransmittedShare: undefined } },
            ws: { firstAnswerLatency: undefined, backpressure: { firstSends: 0, deferredShare: undefined } },
            openMessages: 0,
            evictedOpenMessages: 0,
            unrecordedSamples: 0
        });
    });

    it('hands every diagnostic and settlement on unchanged, in order and each on its carrier', () => {
        const { events, sink } = createRecordingSink(() => 0);
        const rtcSent = { ...SENT, carrier: 'rtc' } satisfies ALDeliverySettlement;

        sink.settlements.ws(STARTED);
        sink.diagnostics(DEFERRED);
        sink.diagnostics(QUEUE_HIGH_WATER);
        sink.settlements.ws(SENT);
        sink.settlements.rtc(rtcSent);
        sink.settlements.ws(ACKNOWLEDGED);

        expect(events).toEqual([
            ['ws', STARTED],
            ['diagnostics', DEFERRED],
            ['diagnostics', QUEUE_HIGH_WATER],
            ['ws', SENT],
            ['rtc', rtcSent],
            ['ws', ACKNOWLEDGED]
        ]);
        // The same objects, not copies: the measurement keeps nothing of an event it could have altered.
        [STARTED, DEFERRED, QUEUE_HIGH_WATER, SENT, rtcSent, ACKNOWLEDGED].forEach((stated, index) => {
            expect(events[index][1]).toBe(stated);
        });
    });

    // A deferral arrives on the diagnostics port and the send and its receipt on a settlement sink.
    it('times a receipt on its monotonic clock, never on the settlements\' own stamps', () => {
        let monotonicMs = 50;
        const { sink } = createRecordingSink(() => monotonicMs);

        sink.settlements.ws(STARTED);
        sink.diagnostics(DEFERRED);
        monotonicMs = 70;
        sink.settlements.ws(SENT);
        monotonicMs = 190;
        sink.settlements.ws({ ...ACKNOWLEDGED, atMs: 1 });
        monotonicMs = 250;

        expect(sink.readReport()).toMatchObject({
            ws: {
                receiptLatency: {
                    receiver: { meanMs: 120, variationMs: 60, sampleCount: 1, lastSampleAgeMs: 60 },
                    hop: undefined
                },
                loss: { firstAttemptCompletions: 1, retransmittedMessages: 0 },
                firstAnswerLatency: { meanMs: 120, sampleCount: 1 },
                backpressure: {
                    firstSends: 1,
                    deferredFirstSends: 1,
                    deferredShare: { mean: 1, sampleCount: 1, lastSampleAgeMs: 180 }
                }
            },
            rtc: { receiptLatency: [] },
            openMessages: 0,
            unrecordedSamples: 0
        });
    });

    it('hands on an event its measurement cannot record, as the sink behind it would have received it', () => {
        const reported: string[] = [];
        vi.spyOn(console, 'error').mockImplementation((message: string) => {
            reported.push(message);
        });
        const { events, sink } = createRecordingSink(() => {
            throw new Error('clock failed');
        });

        sink.settlements.ws(STARTED);
        sink.diagnostics(DEFERRED);

        expect(events).toEqual([['ws', STARTED], ['diagnostics', DEFERRED]]);
        expect(reported).toEqual(['AL outbound link estimate failed to record an observation']);
    });

    it('reports the first recording failure of its connect alone, and hands every event on', () => {
        const reported: string[] = [];
        vi.spyOn(console, 'error').mockImplementation((message: string) => {
            reported.push(message);
        });
        const { events, sink } = createRecordingSink(() => {
            throw new Error('clock failed');
        });

        sink.settlements.ws(STARTED);
        sink.settlements.ws(SENT);
        sink.settlements.ws(ACKNOWLEDGED);

        expect(events).toEqual([['ws', STARTED], ['ws', SENT], ['ws', ACKNOWLEDGED]]);
        expect(reported).toEqual(['AL outbound link estimate failed to record an observation']);
    });

    it.each([Number.NaN, Number.POSITIVE_INFINITY])(
        'records nothing of a settlement its clock stamps %s, reports it once and hands every one on unchanged',
        (unusableInstant) => {
            const report = vi.spyOn(console, 'error').mockImplementation(() => {});
            let monotonicMs = unusableInstant;
            const { events, sink } = createRecordingSink(() => monotonicMs);

            sink.settlements.ws(STARTED);
            sink.settlements.ws(SENT);
            monotonicMs = 100;

            expect(events).toEqual([['ws', STARTED], ['ws', SENT]]);
            expect(events[0][1]).toBe(STARTED);
            expect(report).toHaveBeenCalledTimes(1);
            // A record stamped with no instant would never age: the message was not opened at all.
            expect(sink.readReport()).toEqual(createRecordingSink(() => 0).sink.readReport());
        }
    );

    it('reads at the last finite instant its clock stated when the clock states none at the read', () => {
        let monotonicMs = 50;
        const { sink } = createRecordingSink(() => monotonicMs);

        sink.settlements.ws(STARTED);
        sink.settlements.ws(SENT);
        monotonicMs = 170;
        sink.settlements.ws(ACKNOWLEDGED);
        monotonicMs = 250;
        const atLastFiniteInstant = sink.readReport();
        monotonicMs = Number.NaN;

        expect(atLastFiniteInstant.ws.receiptLatency.receiver).toMatchObject({ meanMs: 120, lastSampleAgeMs: 80 });
        expect(sink.readReport()).toEqual(atLastFiniteInstant);
    });

    it.each([
        ['an attempt with no id', { kind: 'attempt-started', ...STAMP, attemptId: undefined }],
        ['an acknowledgement with no peer lists', { kind: 'acknowledgement', ...STAMP, mode: 'receiver', complete: false }],
        ['no settlement at all', null]
    ])('hands on %s unchanged and records nothing of it', (_, stated) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { events, sink } = createRecordingSink(() => 0);
        const stateUnchecked = sink.settlements.rtc as UncheckedSettlementSink;

        sink.settlements.rtc(STARTED);
        stateUnchecked(stated);

        expect(events).toEqual([['rtc', STARTED], ['rtc', stated]]);
        expect(sink.readReport()).toEqual({ ...createRecordingSink(() => 0).sink.readReport(), openMessages: 1 });
    });

    it('lets a throw of the sink behind it reach its caller, having recorded the event first', () => {
        let monotonicMs = 0;
        const sink = new BrowserOutboundLinkEstimatesSink({
            diagnostics: () => {},
            settlements: {
                ws: () => {
                    throw new Error('application sink failed');
                },
                rtc: () => {}
            },
            nowMonotonicMs: () => monotonicMs
        });

        expect(() => sink.settlements.ws(STARTED)).toThrow('application sink failed');
        expect(() => sink.settlements.ws(SENT)).toThrow('application sink failed');
        monotonicMs = 30;
        expect(() => sink.settlements.ws(ACKNOWLEDGED)).toThrow('application sink failed');

        expect(sink.readReport().ws.receiptLatency.receiver).toMatchObject({ meanMs: 30, sampleCount: 1 });
    });
});
