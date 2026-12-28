import { describe, expect, it } from 'vitest';

import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type { ALReceiptMode } from '@shared/al-contracts/al-policy.ts';
import type { ALDeliveryAttemptOutcome, ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    toALOutboundAckTimeoutRepairHintEffectId,
    toALOutboundFirstHopResendIdentity,
    toALOutboundQueueClaimIdentity
} from '@shared/alm/outbound/attempt-identity/al-outbound-attempt-identity.ts';
import type { ALOutboundCongestionDiagnostic } from '@shared/alm/outbound/congestion/al-outbound-congestion-diagnostic.ts';
import {
    AL_LINK_ESTIMATE_GAINS,
    ALOutboundLinkEstimates
} from '@shared/alm/outbound/link-estimate/al-outbound-link-estimates.ts';
import {
    toALOutboundAttemptIdentity,
    toALOutboundEffectId,
    toALOutboundRepairGapAttemptIdentity
} from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

const CONFIG: ALOutboundLinkEstimates.Config = {
    maxOpenMessages: 64,
    openMessageMaxAgeMs: 60_000,
    maxRtcPaths: 16,
    idleAfterMs: 60_000,
    gains: AL_LINK_ESTIMATE_GAINS
};
/** What a connect reads before any observation. */
const IDLE_FIGURES = new ALOutboundLinkEstimates(CONFIG).readFigures(0);
const INITIAL = toALOutboundAttemptIdentity({});
const ACK_TIMEOUT_RESEND = (msgId: string) => toALOutboundAckTimeoutRepairHintEffectId(msgId, { attempts: 1, deadlineAtMs: 5_000 });

interface Leg {
    readonly msgId: string;
    readonly carrier: ALDeliveryCarrier;
}

/** A settlement's own `atMs` is the server-clock estimate, which the estimator must never read: every one says 0. */
function stamp(leg: Leg) {
    return { msgId: leg.msgId, carrier: leg.carrier, traceId: `trace-${leg.msgId}`, atMs: 0 };
}

function attemptId(leg: Leg, attemptIdentity: string, copy = 0): string {
    return toALOutboundEffectId(['send', leg.msgId, 'immediate', attemptIdentity, copy, `fingerprint-${copy}`]);
}

function started(leg: Leg, attemptIdentity = INITIAL, copy = 0): ALDeliverySettlement {
    return { kind: 'attempt-started', ...stamp(leg), attemptId: attemptId(leg, attemptIdentity, copy) };
}

function settled(
    leg: Leg,
    outcome: ALDeliveryAttemptOutcome,
    attempt: { readonly attemptIdentity?: string; readonly copy?: number; readonly submissionAttempted?: boolean; } = {}
): ALDeliverySettlement {
    return {
        kind: 'attempt-settled',
        ...stamp(leg),
        attemptId: attemptId(leg, attempt.attemptIdentity ?? INITIAL, attempt.copy ?? 0),
        outcome,
        submissionAttempted: attempt.submissionAttempted ?? outcome === 'sent',
        detail: undefined,
        willRetry: outcome === 'not-ready'
    };
}

function toAcknowledgement(leg: Leg, mode: ALReceiptMode, confirmedPeerIds: readonly string[]) {
    const hopModes = mode === 'hop' || mode === 'subtree';
    return {
        kind: 'acknowledgement',
        ...stamp(leg),
        mode,
        confirmedHopPeerIds: hopModes ? confirmedPeerIds : ['a-hop-that-is-no-recipient'],
        unconfirmedHopPeerIds: [],
        expectedRecipientPeerIds: confirmedPeerIds,
        confirmedRecipientPeerIds: confirmedPeerIds,
        unconfirmedRecipientPeerIds: [],
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: []
    } satisfies Partial<ALDeliverySettlement>;
}

function acknowledged(leg: Leg, mode: ALReceiptMode, confirmedPeerIds: readonly string[]): ALDeliverySettlement {
    return { ...toAcknowledgement(leg, mode, confirmedPeerIds), complete: true };
}

/** A receipt that still awaits a peer. */
function partlyAcknowledged(leg: Leg, mode: ALReceiptMode, confirmedPeerIds: readonly string[]): ALDeliverySettlement {
    return { ...toAcknowledgement(leg, mode, confirmedPeerIds), complete: false };
}

function receiptExhausted(leg: Leg, cause: 'budget' | 'hop-refused'): ALDeliverySettlement {
    return {
        kind: 'receipt-exhausted',
        ...stamp(leg),
        mode: 'hop',
        confirmedPeerIds: [],
        refusedPeerIds: [],
        unconfirmedPeerIds: ['peer-a'],
        outsideAudiencePeerIds: [],
        detail: 'ended',
        ...(cause === 'budget' ? { cause } : { cause, refusals: [] })
    };
}

function deferred(leg: Leg): ALOutboundCongestionDiagnostic {
    return {
        kind: 'congestion',
        carrier: leg.carrier,
        cause: 'backpressured',
        action: 'defer',
        priority: 1,
        msgId: leg.msgId,
        atMs: 0,
        traceId: `trace-${leg.msgId}`,
        corrId: leg.msgId
    };
}

/** One message sent once at `sentAtMs` and confirmed by `peerId` `latencyMs` later. */
function recordFirstAttemptReceipt(
    estimates: ALOutboundLinkEstimates,
    leg: Leg,
    receipt: { readonly mode: ALReceiptMode; readonly peerId: string; readonly sentAtMs: number; readonly latencyMs: number; }
): void {
    estimates.recordSettlement(started(leg), receipt.sentAtMs);
    estimates.recordSettlement(settled(leg, 'sent'), receipt.sentAtMs);
    estimates.recordSettlement(acknowledged(leg, receipt.mode, [receipt.peerId]), receipt.sentAtMs + receipt.latencyMs);
}

type MessageFate = 'received' | 'resent-then-received' | 'given-up';

/** Seven in ten messages get their receipt at once, two in ten after one resend, and one in ten never. */
function toSeededFate(draw: number): MessageFate {
    if (draw >= 0.3) {
        return 'received';
    }
    return draw < 0.1 ? 'given-up' : 'resent-then-received';
}

function recordMessageOfFate(
    estimates: ALOutboundLinkEstimates,
    leg: Leg,
    message: { readonly fate: MessageFate; readonly sentAtMs: number; }
): void {
    const { fate, sentAtMs } = message;
    estimates.recordSettlement(started(leg), sentAtMs);
    estimates.recordSettlement(settled(leg, 'sent'), sentAtMs);
    if (fate !== 'received') {
        estimates.recordSettlement(started(leg, ACK_TIMEOUT_RESEND(leg.msgId)), sentAtMs + 6);
    }
    estimates.recordSettlement(
        fate === 'given-up' ? receiptExhausted(leg, 'budget') : acknowledged(leg, 'hop', ['peer-a']),
        sentAtMs + 8
    );
}

/** A first send the carrier holds back twice before it takes it, each time under the same attempt. */
function recordDeferredFirstSend(estimates: ALOutboundLinkEstimates, leg: Leg, atMs: number): void {
    for (let deferral = 0; deferral < 2; deferral += 1) {
        estimates.recordDiagnostic(deferred(leg));
        estimates.recordSettlement(settled(leg, 'not-ready'), atMs);
        estimates.recordSettlement(started(leg), atMs);
    }
}

function readSeededWsVariationMs(spreadMs: number): number {
    const estimates = new ALOutboundLinkEstimates(CONFIG);
    const random = createSeededRandom(7);
    for (let index = 0; index < 200; index += 1) {
        recordFirstAttemptReceipt(estimates, ws(`m${index}`), {
            mode: 'receiver',
            peerId: 'peer-a',
            sentAtMs: index * 1_000,
            latencyMs: 300 + (random() - 0.5) * spreadMs
        });
    }
    return estimates.readFigures(200_000).ws.receiptLatency.receiver?.variationMs ?? Number.NaN;
}

/** Three hundred seeded messages over both carriers, some deferred, some resent, confirmed by one of five peers. */
function readSeededMixedFigures(): ALOutboundLinkEstimates.Figures {
    const estimates = new ALOutboundLinkEstimates(CONFIG);
    const random = createSeededRandom(42);
    for (let index = 0; index < 300; index += 1) {
        const leg = random() < 0.5 ? rtc(`m${index}`) : ws(`m${index}`);
        estimates.recordSettlement(started(leg), index * 7);
        if (random() < 0.2) {
            estimates.recordDiagnostic(deferred(leg));
        }
        estimates.recordSettlement(settled(leg, 'sent'), index * 7);
        if (random() < 0.2) {
            estimates.recordSettlement(started(leg, ACK_TIMEOUT_RESEND(leg.msgId)), index * 7 + 3);
        }
        estimates.recordSettlement(
            acknowledged(leg, random() < 0.5 ? 'hop' : 'receiver', [`peer-${Math.floor(random() * 5)}`]),
            index * 7 + random() * 6
        );
    }
    return estimates.readFigures(2_100);
}

function rtc(msgId: string): Leg {
    return { msgId, carrier: 'rtc' };
}

function ws(msgId: string): Leg {
    return { msgId, carrier: 'ws' };
}

describe('ALOutboundLinkEstimates', () => {
    it('reads the idle baseline, with no sample on any path, before any settlement', () => {
        const figures = new ALOutboundLinkEstimates(CONFIG).readFigures(1_000);

        const carrier = {
            loss: {
                firstAttemptCompletions: 0,
                retransmittedMessages: 0,
                receiptExhaustedMessages: 0,
                retransmittedShare: undefined
            },
            backpressure: { firstSends: 0, deferredFirstSends: 0, deferredShare: undefined }
        };
        expect(figures).toStrictEqual({
            rtc: { receiptLatency: [], ...carrier },
            ws: {
                receiptLatency: { hop: undefined, subtree: undefined, receiver: undefined, leader: undefined },
                firstAnswerLatency: undefined,
                ...carrier
            },
            openMessages: 0,
            evictedOpenMessages: 0,
            unrecordedSamples: 0
        });
    });

    it('times a first send\'s receipt from its `sent` settlement on the instants its owner passes', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(rtc('m1')), 1_000);
        estimates.recordSettlement(settled(rtc('m1'), 'sent'), 1_010);
        estimates.recordSettlement(acknowledged(rtc('m1'), 'hop', ['peer-a']), 1_090);

        expect(estimates.readFigures(1_190).rtc.receiptLatency).toEqual([
            { mode: 'hop', peerId: 'peer-a', meanMs: 80, variationMs: 40, sampleCount: 1, lastSampleAgeMs: 100 }
        ]);
    });

    it('settles near the mean of seeded latencies, with a variation that follows their spread', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);
        const random = createSeededRandom(20_261_223);

        for (let index = 0; index < 400; index += 1) {
            recordFirstAttemptReceipt(estimates, rtc(`m${index}`), {
                mode: 'hop',
                peerId: 'peer-a',
                sentAtMs: index * 100,
                latencyMs: 120 + (random() - 0.5) * 60
            });
        }

        const [path] = estimates.readFigures(40_000).rtc.receiptLatency;
        // Uniform latencies 30 ms either side of 120 ms deviate from it by 15 ms on average.
        expect(path.sampleCount).toBe(400);
        expect(path.meanMs).toBeGreaterThan(108);
        expect(path.meanMs).toBeLessThan(132);
        expect(path.variationMs).toBeGreaterThan(7);
        expect(path.variationMs).toBeLessThan(24);
    });

    it('widens the variation when the seeded spread widens', () => {
        expect(readSeededWsVariationMs(400)).toBeGreaterThan(readSeededWsVariationMs(20) * 4);
    });

    it('takes no latency sample from the receipt of a message a receipt wait resent, and counts it retransmitted', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(rtc('m1')), 1_000);
        estimates.recordSettlement(settled(rtc('m1'), 'sent'), 1_000);
        estimates.recordSettlement(started(rtc('m1'), ACK_TIMEOUT_RESEND('m1')), 3_000);
        estimates.recordSettlement(settled(rtc('m1'), 'sent', { attemptIdentity: ACK_TIMEOUT_RESEND('m1') }), 3_000);
        estimates.recordSettlement(acknowledged(rtc('m1'), 'hop', ['peer-a']), 3_050);

        const { rtc: figures, unrecordedSamples } = estimates.readFigures(3_050);
        expect(figures.receiptLatency).toEqual([]);
        expect(figures.loss).toEqual({
            firstAttemptCompletions: 0,
            retransmittedMessages: 1,
            receiptExhaustedMessages: 0,
            retransmittedShare: { mean: 1, sampleCount: 1, lastSampleAgeMs: 50 }
        });
        expect(unrecordedSamples).toBe(0);
    });

    it('counts a message once however many windows resend it, the first-hop wait\'s resend included', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);
        const firstHopResend = toALOutboundFirstHopResendIdentity('m1', { attempts: 2, deadlineAtMs: 4_000 });
        const laterResend = toALOutboundAckTimeoutRepairHintEffectId('m1', { attempts: 2, deadlineAtMs: 9_000 });

        estimates.recordSettlement(started(rtc('m1')), 1_000);
        estimates.recordSettlement(settled(rtc('m1'), 'sent'), 1_000);
        estimates.recordSettlement(started(rtc('m1'), firstHopResend), 2_000);
        estimates.recordSettlement(started(rtc('m1'), ACK_TIMEOUT_RESEND('m1')), 3_000);
        estimates.recordSettlement(started(rtc('m1'), laterResend), 5_000);

        expect(estimates.readFigures(5_000).rtc.loss.retransmittedMessages).toBe(1);
    });

    it('takes no sample after a repair a peer asked for or a queue row claimed again, and counts neither as loss', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);
        const repair = toALOutboundRepairGapAttemptIdentity(
            { trigger: 'nack', requestedByPeerId: 'peer-a', failedPeerIds: [], missingRanges: [], gapRequestNumber: 1 },
            'track-1',
            4
        );

        estimates.recordSettlement(started(rtc('m1')), 1_000);
        estimates.recordSettlement(settled(rtc('m1'), 'sent'), 1_000);
        estimates.recordSettlement(started(rtc('m1'), repair), 1_500);
        estimates.recordSettlement(acknowledged(rtc('m1'), 'hop', ['peer-a']), 1_600);
        estimates.recordSettlement(started(ws('m2'), toALOutboundQueueClaimIdentity(1, 't1')), 2_000);
        estimates.recordSettlement(settled(ws('m2'), 'sent', { attemptIdentity: toALOutboundQueueClaimIdentity(1, 't1') }), 2_000);
        estimates.recordSettlement(started(ws('m2'), toALOutboundQueueClaimIdentity(2, 't1')), 2_500);
        estimates.recordSettlement(acknowledged(ws('m2'), 'receiver', ['peer-b']), 2_600);

        const figures = estimates.readFigures(2_600);
        expect(figures.rtc.receiptLatency).toEqual([]);
        expect(figures.ws.receiptLatency.receiver).toBeUndefined();
        expect(figures.rtc.loss).toMatchObject({ firstAttemptCompletions: 0, retransmittedMessages: 0 });
        expect(figures.ws.loss).toMatchObject({ firstAttemptCompletions: 0, retransmittedMessages: 0 });
    });

    it('takes no sample when a first send failed after its submission began, since a copy may have left', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(rtc('m1')), 1_000);
        estimates.recordSettlement(settled(rtc('m1'), 'failed', { submissionAttempted: true }), 1_005);
        estimates.recordSettlement(started(rtc('m1')), 1_400);
        estimates.recordSettlement(settled(rtc('m1'), 'sent'), 1_400);
        estimates.recordSettlement(acknowledged(rtc('m1'), 'hop', ['peer-a']), 1_450);

        const figures = estimates.readFigures(1_450);
        expect(figures.rtc.receiptLatency).toEqual([]);
        expect(figures.rtc.loss).toMatchObject({ firstAttemptCompletions: 0, retransmittedMessages: 0 });
    });

    it('times a WS send that follows a failure before submission, under the same attempt', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(ws('m1')), 1_000);
        estimates.recordSettlement(settled(ws('m1'), 'failed', { submissionAttempted: false }), 1_200);
        estimates.recordSettlement(started(ws('m1')), 1_400);
        estimates.recordSettlement(settled(ws('m1'), 'sent'), 1_400);
        estimates.recordSettlement(acknowledged(ws('m1'), 'hop', ['peer-a']), 1_460);

        expect(estimates.readFigures(1_460).ws.receiptLatency.hop).toMatchObject({ meanMs: 60, sampleCount: 1 });
    });

    it('counts no first send and takes no sample when the first attempt never left and a resend\'s did', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(ws('m1')), 1_000);
        estimates.recordSettlement(settled(ws('m1'), 'not-ready'), 1_000);
        estimates.recordSettlement(started(ws('m1'), ACK_TIMEOUT_RESEND('m1')), 3_000);
        estimates.recordSettlement(settled(ws('m1'), 'sent', { attemptIdentity: ACK_TIMEOUT_RESEND('m1') }), 3_000);
        estimates.recordSettlement(acknowledged(ws('m1'), 'hop', ['peer-a']), 3_040);

        const figures = estimates.readFigures(3_040);
        expect(figures.ws.backpressure).toEqual(IDLE_FIGURES.ws.backpressure);
        expect(figures.ws.receiptLatency.hop).toBeUndefined();
        expect(figures.ws.firstAnswerLatency).toBeUndefined();
        expect(figures.ws.loss).toMatchObject({ firstAttemptCompletions: 0, retransmittedMessages: 1 });
    });

    it('keeps the `hop`, `subtree` and `receiver` receipts of one peer in separate estimates', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);
        const sample = { peerId: 'peer-a', sentAtMs: 1_000 };

        recordFirstAttemptReceipt(estimates, rtc('m1'), { ...sample, mode: 'hop', latencyMs: 20 });
        recordFirstAttemptReceipt(estimates, rtc('m2'), { ...sample, mode: 'subtree', latencyMs: 200 });
        recordFirstAttemptReceipt(estimates, rtc('m3'), { ...sample, mode: 'receiver', latencyMs: 900 });
        recordFirstAttemptReceipt(estimates, rtc('m4'), { ...sample, mode: 'hop', latencyMs: 20 });

        expect(
            estimates.readFigures(2_000).rtc.receiptLatency.map(({ mode, meanMs, sampleCount }) => ({
                mode,
                meanMs,
                sampleCount
            }))
        ).toEqual([
            { mode: 'hop', meanMs: 20, sampleCount: 2 },
            { mode: 'subtree', meanMs: 200, sampleCount: 1 },
            { mode: 'receiver', meanMs: 900, sampleCount: 1 }
        ]);
    });

    it('keys an RTC estimate by peer and a WS estimate by the connection, whichever peer confirms', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);
        const sample = { mode: 'receiver' as const, sentAtMs: 1_000 };

        recordFirstAttemptReceipt(estimates, rtc('m1'), { ...sample, peerId: 'peer-a', latencyMs: 40 });
        recordFirstAttemptReceipt(estimates, rtc('m2'), { ...sample, peerId: 'peer-b', latencyMs: 400 });
        recordFirstAttemptReceipt(estimates, ws('m3'), { ...sample, peerId: 'peer-a', latencyMs: 80 });
        recordFirstAttemptReceipt(estimates, ws('m4'), { ...sample, peerId: 'peer-b', latencyMs: 80 });

        const figures = estimates.readFigures(2_000);
        expect(figures.rtc.receiptLatency).toMatchObject([
            { peerId: 'peer-a', mode: 'receiver', meanMs: 40, sampleCount: 1 },
            { peerId: 'peer-b', mode: 'receiver', meanMs: 400, sampleCount: 1 }
        ]);
        expect(figures.ws.receiptLatency.receiver).toMatchObject({ meanMs: 80, sampleCount: 2 });
        expect(figures.ws.receiptLatency.hop).toBeUndefined();
    });

    it('samples each peer once as a cumulative acknowledgement list grows', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(rtc('m1')), 1_000);
        estimates.recordSettlement(settled(rtc('m1'), 'sent'), 1_000);
        estimates.recordSettlement(partlyAcknowledged(rtc('m1'), 'receiver', ['peer-a']), 1_050);
        estimates.recordSettlement(partlyAcknowledged(rtc('m1'), 'receiver', ['peer-a', 'peer-b']), 1_300);
        estimates.recordSettlement(acknowledged(rtc('m1'), 'receiver', ['peer-a', 'peer-b', 'peer-c']), 1_700);

        const figures = estimates.readFigures(1_700);
        expect(figures.rtc.receiptLatency).toMatchObject([
            { peerId: 'peer-a', meanMs: 50, sampleCount: 1 },
            { peerId: 'peer-b', meanMs: 300, sampleCount: 1 },
            { peerId: 'peer-c', meanMs: 700, sampleCount: 1 }
        ]);
        expect(figures.rtc.loss.firstAttemptCompletions).toBe(1);
        expect(figures.openMessages).toBe(0);
    });

    it('takes one share sample, a 0, when a receipt completes on its first attempt after a partial acknowledgement', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(rtc('m1')), 1_000);
        estimates.recordSettlement(settled(rtc('m1'), 'sent'), 1_000);
        estimates.recordSettlement(partlyAcknowledged(rtc('m1'), 'receiver', ['peer-a']), 1_100);

        expect(estimates.readFigures(1_100).rtc.loss).toEqual(IDLE_FIGURES.rtc.loss);

        estimates.recordSettlement(acknowledged(rtc('m1'), 'receiver', ['peer-a', 'peer-b']), 1_400);

        expect(estimates.readFigures(1_500).rtc.loss).toEqual({
            firstAttemptCompletions: 1,
            retransmittedMessages: 0,
            receiptExhaustedMessages: 0,
            retransmittedShare: { mean: 0, sampleCount: 1, lastSampleAgeMs: 100 }
        });
    });

    it('takes one share sample, a 1, from a message a receipt wait resent after part of its receipt', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(rtc('m1')), 0);
        estimates.recordSettlement(settled(rtc('m1'), 'sent'), 0);
        estimates.recordSettlement(partlyAcknowledged(rtc('m1'), 'receiver', ['peer-a']), 100);
        estimates.recordSettlement(started(rtc('m1'), ACK_TIMEOUT_RESEND('m1')), 2_000);
        estimates.recordSettlement(acknowledged(rtc('m1'), 'receiver', ['peer-a', 'peer-b']), 2_500);

        expect(estimates.readFigures(2_500).rtc.loss).toEqual({
            firstAttemptCompletions: 0,
            retransmittedMessages: 1,
            receiptExhaustedMessages: 0,
            retransmittedShare: { mean: 1, sampleCount: 1, lastSampleAgeMs: 500 }
        });
    });

    it('takes no share sample from a WS receipt that ends incomplete, as a `timed-out` one is stated', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(ws('m1')), 1_000);
        estimates.recordSettlement(settled(ws('m1'), 'sent'), 1_000);
        estimates.recordSettlement(partlyAcknowledged(ws('m1'), 'receiver', []), 1_030);
        estimates.recordSettlement(partlyAcknowledged(ws('m1'), 'receiver', ['peer-a']), 9_000);

        const figures = estimates.readFigures(9_000);
        expect(figures.ws.loss).toEqual(IDLE_FIGURES.ws.loss);
        expect(figures.openMessages).toBe(1);
    });

    it('samples the WS connection once per acknowledgement that confirms someone new', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(ws('m1')), 1_000);
        estimates.recordSettlement(settled(ws('m1'), 'sent'), 1_000);
        estimates.recordSettlement(partlyAcknowledged(ws('m1'), 'receiver', ['peer-a', 'peer-b']), 1_100);
        estimates.recordSettlement(partlyAcknowledged(ws('m1'), 'receiver', ['peer-a', 'peer-b']), 1_150);
        estimates.recordSettlement(acknowledged(ws('m1'), 'receiver', ['peer-a', 'peer-b', 'peer-c']), 1_400);

        expect(estimates.readFigures(1_400).ws.receiptLatency.receiver).toMatchObject({ sampleCount: 2 });
    });

    it('reads the next hops under `hop` and the logical recipients under `receiver`', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        recordFirstAttemptReceipt(estimates, rtc('m1'), { mode: 'receiver', peerId: 'peer-a', sentAtMs: 0, latencyMs: 10 });

        expect(estimates.readFigures(10).rtc.receiptLatency.map((path) => path.peerId)).toEqual(['peer-a']);
    });

    it('takes no sample from an acknowledgement that confirms nobody, and keeps the message open', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(ws('m1')), 1_000);
        estimates.recordSettlement(settled(ws('m1'), 'sent'), 1_000);
        estimates.recordSettlement(partlyAcknowledged(ws('m1'), 'receiver', []), 1_040);

        const figures = estimates.readFigures(1_040);
        expect(figures.ws.receiptLatency.receiver).toBeUndefined();
        expect(figures.ws.loss.firstAttemptCompletions).toBe(0);
        expect(figures.openMessages).toBe(1);
    });

    it('takes no sample from the acknowledgement of a message it never saw dispatched', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(acknowledged(ws('another-tabs-send'), 'receiver', ['peer-a']), 1_040);
        estimates.recordSettlement(receiptExhausted(ws('another-tabs-other-send'), 'budget'), 1_050);

        expect(estimates.readFigures(1_050)).toEqual(IDLE_FIGURES);
    });

    it('counts a receipt that would be timed before its send, and estimates nothing from it', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(rtc('m1')), 2_000);
        estimates.recordSettlement(settled(rtc('m1'), 'sent'), 2_000);
        estimates.recordSettlement(acknowledged(rtc('m1'), 'hop', ['peer-a', 'peer-b']), 1_900);
        estimates.recordSettlement(started(ws('m2')), 2_000);
        estimates.recordSettlement(settled(ws('m2'), 'sent'), 2_000);
        estimates.recordSettlement(acknowledged(ws('m2'), 'receiver', ['peer-a', 'peer-b']), Number.NaN);

        const figures = estimates.readFigures(2_000);
        // Two RTC peers, and over WS the receipt and the first answer it also is.
        expect(figures.unrecordedSamples).toBe(4);
        expect(figures.rtc.receiptLatency).toEqual([]);
        expect(figures.ws.receiptLatency.receiver).toBeUndefined();
    });

    it('reflects a seeded share of resent and given-up messages in its counts and its share', () => {
        const estimates = new ALOutboundLinkEstimates({ ...CONFIG, maxOpenMessages: 1024 });
        const random = createSeededRandom(1_914);
        const fates = Array.from({ length: 600 }, () => toSeededFate(random()));
        const received = fates.filter((fate) => fate === 'received').length;
        const givenUp = fates.filter((fate) => fate === 'given-up').length;

        fates.forEach((fate, index) => recordMessageOfFate(estimates, rtc(`m${index}`), { fate, sentAtMs: index * 10 }));

        const figures = estimates.readFigures(6_000);
        expect(figures.rtc.loss).toMatchObject({
            firstAttemptCompletions: received,
            retransmittedMessages: 600 - received,
            receiptExhaustedMessages: givenUp
        });
        expect(600 - received).toBeGreaterThan(140);
        expect(600 - received).toBeLessThan(220);
        expect(givenUp).toBeGreaterThan(35);
        expect(figures.rtc.loss.retransmittedShare?.mean).toBeGreaterThan(0.1);
        expect(figures.rtc.loss.retransmittedShare?.mean).toBeLessThan(0.6);
        expect(figures.ws.loss).toEqual(IDLE_FIGURES.ws.loss);
        expect(figures.openMessages).toBe(0);
    });

    it('counts a receipt a hop refused as no loss', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(rtc('m1')), 1_000);
        estimates.recordSettlement(settled(rtc('m1'), 'sent'), 1_000);
        estimates.recordSettlement(receiptExhausted(rtc('m1'), 'hop-refused'), 1_010);

        const figures = estimates.readFigures(1_010);
        expect(figures.rtc.loss).toEqual(IDLE_FIGURES.rtc.loss);
        expect(figures.openMessages).toBe(0);
    });

    it('never counts an attempt that awaits no receipt as loss', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        for (let index = 0; index < 500; index += 1) {
            estimates.recordSettlement(started(rtc(`best-effort-${index}`)), index);
            estimates.recordSettlement(settled(rtc(`best-effort-${index}`), 'sent'), index);
        }

        const figures = estimates.readFigures(500);
        expect(figures.rtc.loss).toEqual(IDLE_FIGURES.rtc.loss);
        expect(figures.rtc.receiptLatency).toEqual([]);
        expect(figures.rtc.backpressure.firstSends).toBe(500);
    });

    it('reads the share of first sends its carrier deferred, per carrier', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);
        const random = createSeededRandom(186);
        let deferredFirstSends = 0;

        for (let index = 0; index < 300; index += 1) {
            const leg = ws(`m${index}`);
            estimates.recordSettlement(started(leg), index);
            if (random() < 0.25) {
                deferredFirstSends += 1;
                recordDeferredFirstSend(estimates, leg, index);
            }
            estimates.recordSettlement(settled(leg, 'sent'), index);
            estimates.recordSettlement(acknowledged(leg, 'receiver', ['peer-a']), index);
        }

        const figures = estimates.readFigures(300);
        expect(figures.ws.backpressure).toMatchObject({ firstSends: 300, deferredFirstSends });
        expect(deferredFirstSends).toBeGreaterThan(50);
        expect(deferredFirstSends).toBeLessThan(100);
        expect(figures.ws.backpressure.deferredShare?.mean).toBeGreaterThan(0.05);
        expect(figures.ws.backpressure.deferredShare?.mean).toBeLessThan(0.6);
        expect(figures.rtc.backpressure).toEqual(IDLE_FIGURES.rtc.backpressure);
    });

    it('marks no first send deferred by a deferral after it, by another action, or of a message it does not hold', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordDiagnostic(deferred(rtc('a-relay-forward')));
        estimates.recordSettlement(started(rtc('m1')), 1_000);
        estimates.recordDiagnostic({ ...deferred(rtc('m1')), action: 'hand-over' });
        estimates.recordDiagnostic({ kind: 'rtc-queued-bytes-high-water', queuedBytes: 9 });
        estimates.recordSettlement(settled(rtc('m1'), 'sent'), 1_000);
        estimates.recordDiagnostic(deferred(rtc('m1')));

        expect(estimates.readFigures(1_000).rtc.backpressure).toEqual({
            firstSends: 1,
            deferredFirstSends: 0,
            deferredShare: { mean: 0, sampleCount: 1, lastSampleAgeMs: 0 }
        });
    });

    it('counts one first send for a message its dispatch sends as several copies', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(rtc('m1'), INITIAL, 0), 1_000);
        estimates.recordSettlement(settled(rtc('m1'), 'sent', { copy: 0 }), 1_000);
        estimates.recordSettlement(started(rtc('m1'), INITIAL, 1), 1_002);
        estimates.recordSettlement(settled(rtc('m1'), 'sent', { copy: 1 }), 1_002);
        estimates.recordSettlement(acknowledged(rtc('m1'), 'hop', ['peer-a', 'peer-b']), 1_030);

        const figures = estimates.readFigures(1_030);
        expect(figures.rtc.backpressure.firstSends).toBe(1);
        expect(figures.rtc.loss).toMatchObject({ firstAttemptCompletions: 1, retransmittedMessages: 0 });
        expect(figures.rtc.receiptLatency).toMatchObject([
            { peerId: 'peer-a', meanMs: 30 },
            { peerId: 'peer-b', meanMs: 30 }
        ]);
    });

    it.each(
        [
            ['expired', (leg: Leg): ALDeliverySettlement => ({ kind: 'expired', ...stamp(leg), detail: 'deadline' })],
            ['cancelled', (leg: Leg): ALDeliverySettlement => ({ kind: 'cancelled', ...stamp(leg) })],
            ['superseded', (leg: Leg): ALDeliverySettlement => ({
                kind: 'superseded',
                ...stamp(leg),
                replacementMsgId: 'm2',
                detail: 'replaced'
            })],
            ['receipt-exhausted', (leg: Leg) => receiptExhausted(leg, 'budget')],
            ['relay-rejected', (leg: Leg): ALDeliverySettlement => ({
                kind: 'relay-rejected',
                ...stamp(leg),
                relayRejection: { relay: 'peer', peerId: 'peer-a', reason: 'membership-fenced' },
                detail: 'refused'
            })]
        ] as const
    )('lets a message go at its `%s` settlement, so a later receipt of it is no sample', (_, toEnd) => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement(started(rtc('m1')), 1_000);
        estimates.recordSettlement(settled(rtc('m1'), 'sent'), 1_000);
        estimates.recordSettlement(toEnd(rtc('m1')), 1_010);
        estimates.recordSettlement(acknowledged(rtc('m1'), 'hop', ['peer-a']), 1_020);

        const figures = estimates.readFigures(1_020);
        expect(figures.openMessages).toBe(0);
        expect(figures.rtc.receiptLatency).toEqual([]);
    });

    it('holds no more open messages than its bound, letting the oldest opened go unsampled', () => {
        const estimates = new ALOutboundLinkEstimates({ ...CONFIG, maxOpenMessages: 8 });

        for (let index = 0; index < 200; index += 1) {
            estimates.recordSettlement(started(rtc(`m${index}`)), index);
            estimates.recordSettlement(settled(rtc(`m${index}`), 'sent'), index);
        }
        estimates.recordSettlement(acknowledged(rtc('m0'), 'hop', ['peer-a']), 300);
        estimates.recordSettlement(acknowledged(rtc('m199'), 'hop', ['peer-b']), 300);

        const figures = estimates.readFigures(300);
        expect(figures.openMessages).toBe(7);
        expect(figures.evictedOpenMessages).toBe(192);
        expect(figures.rtc.receiptLatency.map((path) => path.peerId)).toEqual(['peer-b']);
        expect(figures.unrecordedSamples).toBe(0);
    });

    it('holds no more RTC paths than its bound, letting the path sampled longest ago go', () => {
        const estimates = new ALOutboundLinkEstimates({ ...CONFIG, maxRtcPaths: 3 });
        const sample = { mode: 'hop' as const, latencyMs: 10 };

        recordFirstAttemptReceipt(estimates, rtc('m1'), { ...sample, peerId: 'peer-a', sentAtMs: 1_000 });
        recordFirstAttemptReceipt(estimates, rtc('m2'), { ...sample, peerId: 'peer-b', sentAtMs: 2_000 });
        recordFirstAttemptReceipt(estimates, rtc('m3'), { ...sample, peerId: 'peer-c', sentAtMs: 3_000 });
        recordFirstAttemptReceipt(estimates, rtc('m4'), { ...sample, peerId: 'peer-a', sentAtMs: 4_000 });
        recordFirstAttemptReceipt(estimates, rtc('m5'), { ...sample, peerId: 'peer-d', sentAtMs: 5_000 });
        for (let index = 0; index < 100; index += 1) {
            recordFirstAttemptReceipt(estimates, rtc(`n${index}`), { ...sample, peerId: 'peer-d', sentAtMs: 5_100 });
        }

        expect(estimates.readFigures(5_200).rtc.receiptLatency.map(({ peerId, sampleCount }) => ({ peerId, sampleCount })))
            .toEqual([
                { peerId: 'peer-a', sampleCount: 2 },
                { peerId: 'peer-c', sampleCount: 1 },
                { peerId: 'peer-d', sampleCount: 101 }
            ]);
    });

    it('reads a path as no sample once its last sample is older than the idle bound, and starts it again', () => {
        const estimates = new ALOutboundLinkEstimates({ ...CONFIG, idleAfterMs: 5_000 });
        const sample = { mode: 'hop' as const, peerId: 'peer-a' };

        recordFirstAttemptReceipt(estimates, rtc('m1'), { ...sample, sentAtMs: 1_000, latencyMs: 40 });
        recordFirstAttemptReceipt(estimates, ws('m2'), { ...sample, sentAtMs: 1_000, latencyMs: 40 });

        expect(estimates.readFigures(6_040).rtc.receiptLatency).toMatchObject([{ lastSampleAgeMs: 5_000 }]);
        expect(estimates.readFigures(6_040).ws.receiptLatency.hop).toMatchObject({ lastSampleAgeMs: 5_000 });
        expect(estimates.readFigures(6_041).rtc.receiptLatency).toEqual([]);
        expect(estimates.readFigures(6_041).ws.receiptLatency.hop).toBeUndefined();

        recordFirstAttemptReceipt(estimates, rtc('m3'), { ...sample, sentAtMs: 9_000, latencyMs: 400 });
        recordFirstAttemptReceipt(estimates, ws('m4'), { ...sample, sentAtMs: 9_000, latencyMs: 400 });

        const figures = estimates.readFigures(9_400);
        expect(figures.rtc.receiptLatency).toMatchObject([{ meanMs: 400, variationMs: 200, sampleCount: 1 }]);
        expect(figures.ws.receiptLatency.hop).toMatchObject({ meanMs: 400, variationMs: 200, sampleCount: 1 });
    });

    it('reads an age of 0, never a negative one, at an instant before the last sample', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        recordFirstAttemptReceipt(estimates, rtc('m1'), { mode: 'hop', peerId: 'peer-a', sentAtMs: 1_000, latencyMs: 90 });
        recordFirstAttemptReceipt(estimates, ws('m2'), { mode: 'hop', peerId: 'peer-a', sentAtMs: 1_000, latencyMs: 90 });

        const figures = estimates.readFigures(1_000);
        expect(figures.rtc.receiptLatency).toMatchObject([{ meanMs: 90, lastSampleAgeMs: 0 }]);
        expect(figures.rtc.loss.retransmittedShare).toMatchObject({ mean: 0, lastSampleAgeMs: 0 });
        expect(figures.rtc.backpressure.deferredShare).toMatchObject({ mean: 0, lastSampleAgeMs: 0 });
        expect(figures.ws.receiptLatency.hop).toMatchObject({ meanMs: 90, lastSampleAgeMs: 0 });
        expect(figures.ws.firstAnswerLatency).toMatchObject({ meanMs: 90, lastSampleAgeMs: 0 });
    });

    it('lets a message go once it is older than the age bound, uncounted, and sees nothing of it after', () => {
        const estimates = new ALOutboundLinkEstimates({ ...CONFIG, openMessageMaxAgeMs: 5_000 });

        estimates.recordSettlement(started(rtc('m1')), 1_000);
        estimates.recordSettlement(settled(rtc('m1'), 'sent'), 1_000);
        estimates.recordSettlement(started(rtc('m2')), 2_000);
        estimates.recordSettlement(settled(rtc('m2'), 'sent'), 2_000);
        expect(estimates.readFigures(6_000).openMessages).toBe(2);
        expect(estimates.readFigures(6_001).openMessages).toBe(1);

        estimates.recordSettlement(started(rtc('m1'), ACK_TIMEOUT_RESEND('m1')), 6_001);
        estimates.recordSettlement(acknowledged(rtc('m1'), 'hop', ['peer-a']), 6_002);
        estimates.recordSettlement(receiptExhausted(rtc('m1'), 'budget'), 6_003);
        estimates.recordSettlement(acknowledged(rtc('m2'), 'hop', ['peer-b']), 6_004);

        const figures = estimates.readFigures(6_004);
        expect(figures.rtc.receiptLatency).toMatchObject([{ peerId: 'peer-b', meanMs: 4_004 }]);
        expect(figures.rtc.loss).toMatchObject({
            firstAttemptCompletions: 1,
            retransmittedMessages: 0,
            receiptExhaustedMessages: 0
        });
        expect(figures).toMatchObject({ openMessages: 0, evictedOpenMessages: 0 });
    });

    it('reads a share as no sample once its last sample is older than the idle bound, and keeps its counts', () => {
        const estimates = new ALOutboundLinkEstimates({ ...CONFIG, idleAfterMs: 5_000 });

        estimates.recordSettlement(started(ws('m1')), 1_000);
        estimates.recordDiagnostic(deferred(ws('m1')));
        estimates.recordSettlement(settled(ws('m1'), 'sent'), 1_000);
        estimates.recordSettlement(started(ws('m1'), ACK_TIMEOUT_RESEND('m1')), 3_000);

        expect(estimates.readFigures(6_000).ws).toMatchObject({
            loss: { retransmittedShare: { mean: 1, sampleCount: 1, lastSampleAgeMs: 3_000 } },
            backpressure: { deferredShare: { mean: 1, sampleCount: 1, lastSampleAgeMs: 5_000 } }
        });
        expect(estimates.readFigures(6_001).ws.backpressure).toEqual({
            firstSends: 1,
            deferredFirstSends: 1,
            deferredShare: undefined
        });
        expect(estimates.readFigures(8_001).ws.loss).toMatchObject({
            retransmittedMessages: 1,
            retransmittedShare: undefined
        });

        recordFirstAttemptReceipt(estimates, ws('m2'), { mode: 'hop', peerId: 'peer-a', sentAtMs: 9_000, latencyMs: 10 });

        // Each share starts again from its next sample, as a latency does: the old 1 is not smoothed into it.
        expect(estimates.readFigures(9_010).ws).toMatchObject({
            loss: { retransmittedMessages: 1, retransmittedShare: { mean: 0, sampleCount: 1, lastSampleAgeMs: 0 } },
            backpressure: { firstSends: 2, deferredShare: { mean: 0, sampleCount: 1, lastSampleAgeMs: 10 } }
        });
    });

    // The first two acknowledgements are a WS `receiver` send's as a real client states them: the server's
    // `admitted` receipt, which confirms nobody, then the complete aggregate.
    it('takes a WS first answer from a message\'s first acknowledgement alone, and from none after a resend', () => {
        const estimates = new ALOutboundLinkEstimates({ ...CONFIG, idleAfterMs: 5_000 });
        const firstHopResend = toALOutboundFirstHopResendIdentity('m2', { attempts: 2, deadlineAtMs: 4_000 });

        estimates.recordSettlement(started(ws('m1')), 1_000);
        estimates.recordSettlement(settled(ws('m1'), 'sent'), 1_000);
        estimates.recordSettlement(partlyAcknowledged(ws('m1'), 'receiver', []), 1_030);
        estimates.recordSettlement(acknowledged(ws('m1'), 'receiver', ['peer-a']), 1_400);
        estimates.recordSettlement(started(ws('m2')), 2_000);
        estimates.recordSettlement(settled(ws('m2'), 'sent'), 2_000);
        estimates.recordSettlement(started(ws('m2'), firstHopResend), 4_000);
        estimates.recordSettlement(partlyAcknowledged(ws('m2'), 'receiver', []), 4_010);
        estimates.recordSettlement(started(rtc('m3')), 4_000);
        estimates.recordSettlement(settled(rtc('m3'), 'sent'), 4_000);
        estimates.recordSettlement(acknowledged(rtc('m3'), 'hop', ['peer-a']), 4_020);

        expect(estimates.readFigures(4_020).ws.firstAnswerLatency).toEqual({
            meanMs: 30,
            variationMs: 15,
            sampleCount: 1,
            lastSampleAgeMs: 2_990
        });
        expect(estimates.readFigures(6_031).ws.firstAnswerLatency).toBeUndefined();
    });

    it('ignores an attempt whose id names no send, and every settlement that states no attempt or receipt', () => {
        const estimates = new ALOutboundLinkEstimates(CONFIG);

        estimates.recordSettlement({ kind: 'attempt-started', ...stamp(rtc('m1')), attemptId: 'm1-attempt' }, 1_000);
        estimates.recordSettlement({ kind: 'attempt-started', ...stamp(rtc('m1')), attemptId: '%E0%A4%A' }, 1_000);
        estimates.recordSettlement({ kind: 'staged', ...stamp(rtc('m1')) }, 1_000);
        estimates.recordSettlement(started(rtc('m2'), ACK_TIMEOUT_RESEND('m2')), 1_000);

        expect(estimates.readFigures(1_000)).toEqual(IDLE_FIGURES);
    });

    it('reads the same figures for the same observations', () => {
        const figures = readSeededMixedFigures();

        expect(readSeededMixedFigures()).toEqual(figures);
        expect(figures.rtc.receiptLatency.length).toBeGreaterThan(0);
        expect(figures.ws.loss.retransmittedMessages).toBeGreaterThan(0);
    });
});
