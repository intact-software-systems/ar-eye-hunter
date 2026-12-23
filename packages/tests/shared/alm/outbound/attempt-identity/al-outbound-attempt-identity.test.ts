import { describe, expect, it } from 'vitest';

import {
    decodeALOutboundSendEffectId,
    resolveALOutboundAttemptDispatchKind,
    toALOutboundAckTimeoutRepairHintEffectId,
    toALOutboundFirstHopResendIdentity,
    toALOutboundQueueClaimIdentity
} from '@shared/alm/outbound/attempt-identity/al-outbound-attempt-identity.ts';
import {
    toALOutboundAttemptIdentity,
    toALOutboundAttemptSends,
    toALOutboundEffectId,
    toALOutboundRepairGapAttemptIdentity,
    toALOutboundRepairHintEffectId
} from '@shared/alm/outbound/to-al-outbound-effect-id.ts';

const ENDED_WINDOW = { attempts: 2, deadlineAtMs: 1_700_000_000_500 };

describe('AL outbound attempt identities', () => {
    it('keeps the identities the stored rows of a message already carry', () => {
        expect(toALOutboundAckTimeoutRepairHintEffectId('m:1', ENDED_WINDOW))
            .toBe('repair-hint:m%3A1:ack-timeout:2:1700000000500');
        expect(toALOutboundFirstHopResendIdentity('m:1', ENDED_WINDOW)).toBe('first-hop:m%3A1:2:1700000000500');
        expect(toALOutboundQueueClaimIdentity(1, '2026-01-01T00:00:00Z')).toBe('["queue",1,"2026-01-01T00:00:00Z"]');
        expect(toALOutboundQueueClaimIdentity(3, null)).toBe('["queue",3,null]');
    });

    it.each(
        [
            ['an immediate first send', 'immediate', toALOutboundAttemptIdentity({})],
            ['a dequeued first send', 'dequeue', toALOutboundQueueClaimIdentity(1, '2026-01-01T00:00:00Z')],
            ['a receipt window\'s resend', 'immediate', toALOutboundAckTimeoutRepairHintEffectId('m:1/a b', ENDED_WINDOW)]
        ] as const
    )('reads the message, phase and identity back from the effect id of %s', (_, phase, attemptIdentity) => {
        const [send] = toALOutboundAttemptSends({
            msgId: 'm:1/a b',
            phase,
            attemptIdentity,
            preparedMessages: [{ to: 'peer-a' }]
        });

        expect(decodeALOutboundSendEffectId(send.effectId).right).toEqual({ msgId: 'm:1/a b', phase, attemptIdentity });
    });

    it.each([
        ['another effect', toALOutboundEffectId(['ack-timeout', 'm1', 2, 9])],
        ['a send with a part missing', 'send:m1:immediate:initial:0'],
        ['a send with a part too many', 'send:m1:immediate:initial:0:fp:extra'],
        ['a send of no known phase', 'send:m1:later:initial:0:fp'],
        ['a send of no identity', 'send:m1:immediate::0:fp'],
        ['a part that is no encoding', 'send:m1:immediate:%E0%A4%A:0:fp'],
        ['an empty text', '']
    ])('refuses %s as a value', (_, effectId) => {
        const decoded = decodeALOutboundSendEffectId(effectId);

        expect(decoded.right).toBeUndefined();
        expect(decoded.left).toEqual(expect.any(String));
    });

    // A claim's number counts the claims of the row, not its sends: a claim that failed before it dispatched is
    // followed by a higher one that sends first, so no number reads as a resend.
    it('reads an admission\'s dispatch from the identity of an immediate send and of any claim of a queue row', () => {
        expect(resolveALOutboundAttemptDispatchKind(toALOutboundAttemptIdentity({}))).toBe('admission-dispatch');
        expect(resolveALOutboundAttemptDispatchKind(toALOutboundQueueClaimIdentity(1, null))).toBe('admission-dispatch');
        expect(resolveALOutboundAttemptDispatchKind(toALOutboundQueueClaimIdentity(2, '2026-01-01T00:00:00Z')))
            .toBe('admission-dispatch');
        expect(resolveALOutboundAttemptDispatchKind(toALOutboundQueueClaimIdentity(17, null))).toBe('admission-dispatch');
    });

    it('reads a receipt wait\'s resend from the identity an ended ACK or first-hop window gives it', () => {
        expect(resolveALOutboundAttemptDispatchKind(toALOutboundAckTimeoutRepairHintEffectId('m1', ENDED_WINDOW)))
            .toBe('receipt-timeout-resend');
        expect(resolveALOutboundAttemptDispatchKind(toALOutboundFirstHopResendIdentity('m1', ENDED_WINDOW)))
            .toBe('receipt-timeout-resend');
    });

    it('reads every other identity as another resend', () => {
        const request = {
            trigger: 'nack' as const,
            requestedByPeerId: 'peer-a',
            failedPeerIds: [],
            orderingTrackKey: 'track-1',
            missingRanges: [{ from: 4, to: 6 }],
            gapRequestNumber: 1
        };

        expect(resolveALOutboundAttemptDispatchKind(toALOutboundRepairHintEffectId('m1', request))).toBe('other-resend');
        expect(resolveALOutboundAttemptDispatchKind(toALOutboundRepairGapAttemptIdentity(request, 'track-1', 4)))
            .toBe('other-resend');
        expect(resolveALOutboundAttemptDispatchKind(toALOutboundEffectId(['nack-retry', 'm1', 'not-yet-in-sync', 1])))
            .toBe('other-resend');
        expect(resolveALOutboundAttemptDispatchKind('[not json')).toBe('other-resend');
        expect(resolveALOutboundAttemptDispatchKind('%E0%A4%A')).toBe('other-resend');
    });
});
