import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type {
    ALDeliveryAdmissionVerdict,
    ALDeliveryAttemptOutcome,
    ALDeliveryFallbackReason,
    ALDeliveryRefusalReason,
    ALDeliverySettlement
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    AL_DELIVERY_FALLBACK_REFUSAL_REASONS,
    AL_FALLBACK_NOT_READY_ATTEMPTS,
    isALDeliveryAdmissionFallbackVerdict,
    isALDeliveryFallbackPastDeadline,
    resolveALDeliveryFallbackTrigger,
    type ALDeliveryFallbackTrigger
} from '@shared/alm/delivery/resolve-al-delivery-fallback-trigger.ts';
import {
    describe,
    expect,
    expectTypeOf,
    it
} from 'vitest';

const MSG_ID = 'msg-1';

function toAttempt(
    outcome: ALDeliveryAttemptOutcome,
    attemptId: string,
    carrier: ALDeliveryCarrier = 'rtc'
): ALDeliverySettlement {
    return {
        kind: 'attempt-settled',
        msgId: MSG_ID,
        carrier,
        atMs: 1,
        attemptId,
        outcome,
        submissionAttempted: outcome === 'sent',
        detail: undefined,
        willRetry: outcome === 'not-ready',
        traceId: 'trace-resolve-al-delivery-fallback-trigger'
    };
}

/** Folds settlements through the trigger the way the registry hook does, stopping at the first hand-over. */
function toTrigger(settlements: readonly ALDeliverySettlement[]): ALDeliveryFallbackTrigger {
    let trigger: ALDeliveryFallbackTrigger = { kind: 'continue', notReadyRun: 0 };
    for (const settlement of settlements) {
        if (trigger.kind === 'fall-back') {
            return trigger;
        }
        trigger = resolveALDeliveryFallbackTrigger({
            settlement,
            leg: 'rtc',
            notReadyRun: trigger.notReadyRun
        });
    }
    return trigger;
}

const RTC_ACKNOWLEDGEMENT: ALDeliverySettlement = {
    kind: 'acknowledgement',
    msgId: MSG_ID,
    carrier: 'rtc',
    atMs: 1,
    mode: 'receiver',
    confirmedHopPeerIds: [],
    unconfirmedHopPeerIds: ['relay-1'],
    expectedRecipientPeerIds: ['b'],
    confirmedRecipientPeerIds: [],
    unconfirmedRecipientPeerIds: ['b'],
    refusedRecipientPeerIds: [],
    outsideAudienceRecipientPeerIds: [],
    complete: false,
    traceId: 'trace-resolve-al-delivery-fallback-trigger'
};

describe('the declared retryable outcomes (D56)', () => {
    it('declares the not-ready bound, the three post-admission reasons and the track-order hand-over (ruling 9)', () => {
        expect(AL_FALLBACK_NOT_READY_ATTEMPTS).toBe(3);
        expectTypeOf<ALDeliveryFallbackReason>().toEqualTypeOf<'not-ready' | 'not-yet-in-sync-exhausted' | 'receipt-exhausted' | 'track-order'>();
    });

    it('keeps capacity out of the refusals that hand over: a send over the bound ends rejected (D78, C1)', () => {
        expectTypeOf<Extract<ALDeliveryRefusalReason, 'capacity'>>().toEqualTypeOf<'capacity'>();
        expect(AL_DELIVERY_FALLBACK_REFUSAL_REASONS).toEqual(['unsupported', 'congested']);
    });

    it('keeps a revoked publisher\'s refused RTC re-plan out of the hand-over: the revoke ends the message (S3-R8)', () => {
        const refusal: ALDeliveryAdmissionVerdict = { kind: 'refused', reason: 'no-publish-grant', detail: 'Revoked.' };

        expect(isALDeliveryAdmissionFallbackVerdict(refusal)).toBe(false);
        expect(resolveALDeliveryFallbackTrigger({
            settlement: {
                kind: 'admission',
                msgId: MSG_ID,
                carrier: 'rtc',
                atMs: 1,
                verdict: refusal,
                trackedReceiptAlgo: 'none',
                traceId: 'trace-resolve-al-delivery-fallback-trigger'
            },
            leg: 'rtc',
            notReadyRun: 2
        })).toEqual({ kind: 'continue', notReadyRun: 2 });
    });

    it('keeps a claim held by another session out of the hand-over: the server decided, the carrier did not fail', () => {
        expect(resolveALDeliveryFallbackTrigger({
            settlement: {
                kind: 'relay-rejected',
                msgId: MSG_ID,
                carrier: 'ws',
                atMs: 1,
                relayRejection: { relay: 'trusted-server', reason: 'held-by-other' },
                detail: 'The server relay refused the message: held-by-other.',
                traceId: 'trace-resolve-al-delivery-fallback-trigger'
            },
            leg: 'ws',
            notReadyRun: 0
        })).toEqual({ kind: 'continue', notReadyRun: 0 });
    });

    it.each(
        [
            [{ kind: 'unroutable', reason: 'no-route', detail: 'no route' }, true],
            [{ kind: 'unroutable', reason: 'circuit-open', detail: 'open' }, true],
            [{ kind: 'unroutable', reason: 'rate-limited', detail: 'limited' }, true],
            [{ kind: 'refused', reason: 'unsupported', detail: 'receiver over rtc' }, true],
            [{ kind: 'refused', reason: 'congested', detail: 'carrier backpressure' }, true],
            [{ kind: 'refused', reason: 'unauthorized', detail: 'denied' }, false],
            [{ kind: 'refused', reason: 'capacity', detail: 'over the volatile bound' }, false],
            [{ kind: 'admitted', durable: false, queuedAttempts: 1 }, false],
            [{ kind: 'expired', detail: 'late' }, false]
        ] satisfies ReadonlyArray<readonly [ALDeliveryAdmissionVerdict, boolean]>
    )('hands %o to the fallback carrier at admission: %s', (verdict, expected) => {
        expect(isALDeliveryAdmissionFallbackVerdict(verdict)).toBe(expected);
    });

    // One guard for the admission-time and the post-admission decision: the deadline instant is already past.
    it.each(
        [
            [undefined, 1_000, false],
            [1_001, 1_000, false],
            [1_000, 1_000, true],
            [999, 1_000, true]
        ] as const
    )('reads a deadline of %s at %s as past: %s', (expiresAtMs, nowMs, expected) => {
        expect(isALDeliveryFallbackPastDeadline(expiresAtMs, nowMs)).toBe(expected);
    });

    it('hands the RTC leg over on its third consecutive not-ready attempt, across its send-prepared rows', () => {
        expect(toTrigger([toAttempt('not-ready', 'send-a'), toAttempt('not-ready', 'send-b')]))
            .toEqual({ kind: 'continue', notReadyRun: 2 });
        expect(
            toTrigger([
                toAttempt('not-ready', 'send-a'),
                toAttempt('not-ready', 'send-b'),
                toAttempt('not-ready', 'send-a')
            ])
        )
            .toEqual({
                kind: 'fall-back',
                reason: 'not-ready',
                detail: '3 consecutive RTC attempts settled not-ready.'
            });
    });

    it('restarts the count on a sent attempt or an acknowledgement', () => {
        expect(
            toTrigger([
                toAttempt('not-ready', 'a'),
                toAttempt('not-ready', 'a'),
                toAttempt('sent', 'b'),
                toAttempt('not-ready', 'a')
            ])
        )
            .toEqual({ kind: 'continue', notReadyRun: 1 });
        expect(
            toTrigger([
                toAttempt('not-ready', 'a'),
                toAttempt('not-ready', 'a'),
                RTC_ACKNOWLEDGEMENT,
                toAttempt('not-ready', 'a')
            ])
        )
            .toEqual({ kind: 'continue', notReadyRun: 1 });
    });

    it('keeps the count across settlements that say nothing about whether the leg carries', () => {
        const started: ALDeliverySettlement = {
            kind: 'attempt-started',
            msgId: MSG_ID,
            carrier: 'rtc',
            atMs: 1,
            attemptId: 'a',
            traceId: 'trace-resolve-al-delivery-fallback-trigger'
        };
        expect(
            toTrigger([
                toAttempt('not-ready', 'a'),
                started,
                toAttempt('cancelled', 'b'),
                toAttempt('not-ready', 'a')
            ])
        )
            .toEqual({ kind: 'continue', notReadyRun: 2 });
    });

    it('hands over at once on a spent receipt or not-yet-in-sync budget', () => {
        expect(toTrigger([{
            kind: 'receipt-exhausted',
            msgId: MSG_ID,
            carrier: 'rtc',
            atMs: 1,
            mode: 'receiver',
            confirmedPeerIds: [],
            refusedPeerIds: [],
            unconfirmedPeerIds: ['b'],
            outsideAudiencePeerIds: [],
            cause: 'budget',
            detail: 'The receipt ran out of retries after 3 of 3.',
            traceId: 'trace-resolve-al-delivery-fallback-trigger'
        }])).toEqual({
            kind: 'fall-back',
            reason: 'receipt-exhausted',
            detail: 'The receipt ran out of retries after 3 of 3.'
        });
        expect(toTrigger([{
            kind: 'not-yet-in-sync-exhausted',
            msgId: MSG_ID,
            carrier: 'rtc',
            atMs: 1,
            detail: 'The not-yet-in-sync retry budget of 3 ran out.',
            traceId: 'trace-resolve-al-delivery-fallback-trigger'
        }])).toEqual({
            kind: 'fall-back',
            reason: 'not-yet-in-sync-exhausted',
            detail: 'The not-yet-in-sync retry budget of 3 ran out.'
        });
    });

    it('moves nothing on a settlement of another carrier', () => {
        expect(
            toTrigger([
                toAttempt('not-ready', 'a', 'ws'),
                toAttempt('not-ready', 'a', 'ws'),
                toAttempt('not-ready', 'a', 'ws')
            ])
        )
            .toEqual({ kind: 'continue', notReadyRun: 0 });
    });
});
