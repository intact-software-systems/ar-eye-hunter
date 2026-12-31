import { describe, expect, it } from 'vitest';

import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    toALOutboundAckTimeoutRepairHintEffectId
} from '@shared/alm/outbound/attempt-identity/al-outbound-attempt-identity.ts';
import { toALOutboundEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';

import {
    toEdgeTrialSettlement
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/observe-outbound-settlements.ts';

const STATED = { msgId: 'm1', carrier: 'rtc', atMs: 5, traceId: 't1' } as const;

function toStartedTry(attemptIdentity: string): ALDeliverySettlement {
    const attemptId = toALOutboundEffectId(['send', 'm1', 'immediate', attemptIdentity, 0, 'print']);
    return { ...STATED, kind: 'attempt-started', attemptId };
}

describe('what the trial notes of a carrier\'s settlements', () => {
    it.each([
        ['the first copy', 'initial', 'admission-dispatch'],
        [
            'a resend after a receipt wait',
            toALOutboundAckTimeoutRepairHintEffectId('m1', { attempts: 1, deadlineAtMs: 2_000 }),
            'receipt-timeout-resend'
        ],
        ['a repair that another page asked for', toALOutboundEffectId(['repair-gap', 'peer', 'track', 1]), 'other-resend']
    ])('names %s', (_, attemptIdentity, reason) => {
        expect(toEdgeTrialSettlement(toStartedTry(attemptIdentity), 9)).toMatchObject({ atMs: 9, msgId: 'm1', reason });
    });

    it('keeps who has confirmed', () => {
        const acknowledgement: ALDeliverySettlement = {
            ...STATED,
            kind: 'acknowledgement',
            mode: 'receiver',
            confirmedHopPeerIds: [],
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: ['a', 'b'],
            confirmedRecipientPeerIds: ['a'],
            unconfirmedRecipientPeerIds: ['b'],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            complete: false
        };
        expect(toEdgeTrialSettlement(acknowledgement, 9)).toEqual({
            atMs: 9,
            msgId: 'm1',
            carrier: 'rtc',
            kind: 'acknowledgement',
            confirmed: ['a'],
            complete: false
        });
    });

    it('leaves out what is no try, confirmation or end', () => {
        expect(toEdgeTrialSettlement({ ...STATED, kind: 'staged' }, 9)).toBeUndefined();
    });
});
