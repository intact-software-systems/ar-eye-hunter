import { describe, expect, it } from 'vitest';

import type { ALDeliveryAttemptOutcome, ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { EdgeCopyOutcomes } from '@shared/alm/edge-delivery/edge-copy-outcomes.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { ALOutboundCongestionEpisodes } from '@shared/alm/outbound/congestion/al-outbound-congestion-episodes.ts';
import {
    AL_LINK_ESTIMATE_GAINS,
    ALOutboundLinkEstimates
} from '@shared/alm/outbound/link-estimate/al-outbound-link-estimates.ts';
import { toALOutboundAttemptSends } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';

const MESSAGE = { msgId: 'message', traceId: 'trace' } as const;

/** What a page measures of its sends, behind the outcomes of two copies of one message. */
class MeasuredCopies {
    readonly stated: ALDeliverySettlement[] = [];
    readonly estimates = new ALOutboundLinkEstimates({
        maxOpenMessages: 8,
        openMessageMaxAgeMs: 60_000,
        maxRtcPaths: 8,
        idleAfterMs: 60_000,
        gains: AL_LINK_ESTIMATE_GAINS
    });
    readonly episodes = new ALOutboundCongestionEpisodes({ maxOpenEpisodes: 8 });
    private readonly outcomes = new EdgeCopyOutcomes((settlement) => this.measure(settlement));

    constructor() {
        this.outcomes.followCopy('copy-1', { msgId: MESSAGE.msgId, number: 1 });
        this.outcomes.followCopy('copy-2', { msgId: MESSAGE.msgId, number: 2 });
    }

    start(msgId: string, atMs: number): void {
        this.outcomes.accept({ kind: 'attempt-started', ...this.toAttempt(msgId, atMs) });
    }

    settle(msgId: string, atMs: number, outcome: ALDeliveryAttemptOutcome): void {
        this.outcomes.accept({
            kind: 'attempt-settled',
            ...this.toAttempt(msgId, atMs),
            outcome,
            submissionAttempted: outcome === 'sent',
            detail: undefined,
            willRetry: outcome === 'not-ready'
        });
    }

    defer(msgId: string, atMs: number): void {
        const event = this.state({
            kind: 'congestion',
            carrier: 'rtc',
            cause: 'backpressured',
            action: 'defer',
            priority: 5,
            msgId,
            traceId: MESSAGE.traceId,
            corrId: 'corr',
            atMs
        });
        this.episodes.recordDiagnostic(event);
        this.estimates.recordDiagnostic(event);
    }

    state(event: ALOutboundRuntimeDiagnosticsEvent): ALOutboundRuntimeDiagnosticsEvent {
        return this.outcomes.toMessageDiagnostic(event);
    }

    confirm(atMs: number): void {
        this.outcomes.accept({
            kind: 'acknowledgement',
            ...MESSAGE,
            carrier: 'rtc',
            atMs,
            mode: 'receiver',
            confirmedHopPeerIds: [],
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: ['bob'],
            confirmedRecipientPeerIds: ['bob'],
            unconfirmedRecipientPeerIds: [],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            complete: true
        });
    }

    private measure(settlement: ALDeliverySettlement): void {
        this.stated.push(settlement);
        this.episodes.recordSettlement(settlement);
        this.estimates.recordSettlement(settlement, settlement.atMs);
    }

    private toAttempt(msgId: string, atMs: number) {
        const attempt = { msgId, phase: 'immediate', attemptIdentity: 'initial', preparedMessages: ['frame'] } as const;
        const [{ effectId }] = toALOutboundAttemptSends(attempt);
        return { msgId, traceId: MESSAGE.traceId, carrier: 'rtc', atMs, attemptId: effectId } as const;
    }
}

describe('what a page measures of a message whose copies edge delivery sends', () => {
    it('ends the episode of a copy that waited for the channel, and counts its message as deferred', () => {
        const copies = new MeasuredCopies();

        copies.start('copy-1', 0);
        copies.defer('copy-1', 0);
        copies.settle('copy-1', 0, 'not-ready');
        copies.start('copy-1', 150);
        copies.settle('copy-1', 150, 'sent');

        expect(copies.episodes.readFigures()).toMatchObject({ openEpisodes: 0, durationMs: { count: 1 } });
        expect(copies.estimates.readFigures(150).rtc.backpressure).toMatchObject({ firstSends: 1, deferredFirstSends: 1 });
    });

    it('counts a message whose second copy was confirmed as sent again, and times no receipt by it', () => {
        const copies = new MeasuredCopies();

        copies.start('copy-1', 0);
        copies.settle('copy-1', 0, 'sent');
        copies.start('copy-2', 2_000);
        copies.settle('copy-2', 2_000, 'sent');
        copies.confirm(2_040);

        expect(copies.estimates.readFigures(2_040).rtc).toMatchObject({
            loss: { firstAttemptCompletions: 0, retransmittedMessages: 1 },
            receiptLatency: []
        });
    });

    it('counts no resend when the first copy never left', () => {
        const copies = new MeasuredCopies();

        copies.start('copy-1', 0);
        copies.settle('copy-1', 0, 'not-ready');
        copies.start('copy-2', 2_000);
        copies.settle('copy-2', 2_000, 'sent');
        copies.confirm(2_040);

        expect(copies.estimates.readFigures(2_040).rtc.loss).toMatchObject({ firstAttemptCompletions: 1, retransmittedMessages: 0 });
    });

    it('settles each attempt under the id it started under', () => {
        const copies = new MeasuredCopies();

        copies.start('copy-1', 0);
        copies.start('copy-2', 2_000);
        copies.settle('copy-1', 2_010, 'sent');
        copies.settle('copy-2', 2_020, 'sent');

        const [first, second, firstSettled, secondSettled] = copies.stated.map((stated) => 'attemptId' in stated ? stated.attemptId : undefined);
        expect([firstSettled, secondSettled]).toEqual([first, second]);
        expect(first).not.toEqual(second);
    });

    it('names the message, not its copy, in the lapse of a copy that was held to the deadline', () => {
        const lapse = {
            kind: 'held-send-expired',
            lane: 'volatile',
            effectKind: 'send-prepared',
            deadlineAtMs: 5_000,
            traceId: MESSAGE.traceId,
            corrId: 'corr'
        } as const;
        const copies = new MeasuredCopies();

        expect(copies.state({ ...lapse, msgId: 'copy-1' })).toEqual({ ...lapse, msgId: MESSAGE.msgId });
        expect(copies.state({ ...lapse, msgId: 'another' })).toEqual({ ...lapse, msgId: 'another' });
    });
});
