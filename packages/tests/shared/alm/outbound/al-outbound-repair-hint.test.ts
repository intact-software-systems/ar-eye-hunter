import { describe, expect, it } from 'vitest';

import type { ALNackPayload, ALPeerRepairControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALOutboundRepairHint } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { decodeALOutboundEffectPayload, type ALOutboundPreparedRead } from '@shared/alm/outbound/al-outbound-effect-validation.ts';
import { toALOutboundControlRepairHint } from '@shared/alm/outbound/control/to-al-outbound-control-repair-hint.ts';
import {
    toALOutboundEffectId,
    toALOutboundRepairGapAttemptIdentity,
    toALOutboundRepairHintEffectId,
    toALOutboundRepairRequesterKey
} from '@shared/alm/outbound/to-al-outbound-effect-id.ts';

import { toTestALNackPayload } from '../../../al-control-test-payloads.ts';

const GAP: ALNackPayload = toTestALNackPayload({
    msgId: 'subject',
    fromPeerId: 'relay',
    toPeerId: 'origin',
    logicalRecipientPeerId: 'leaf',
    reason: 'gap',
    observedAtEpochMs: 1,
    orderingKey: 'feed:origin:1',
    expectedSeq: 2,
    missingRanges: [{ from: 2, to: 2 }]
});

/** A hint carries no prepared copy, so its decoder reads none. */
const NO_PREPARED: ALOutboundPreparedRead<never> = {
    decodePrepared: () => {
        throw new Error('A repair hint carries no prepared copy.');
    },
    message: undefined
};

function toPersistedHint(request: ALOutboundRepairHint) {
    return decodeALOutboundEffectPayload(
        JSON.parse(JSON.stringify({ kind: 'repair-hint', msgId: 'subject', request })),
        'repair-hint-effect',
        NO_PREPARED
    );
}

describe('the repair hint a gap NACK raises (S4ii-R3)', () => {
    it('names the recipient a relay asks the repair for beside the relay that asks', () => {
        const control: ALPeerRepairControlMessage = { type: 'nack', payload: GAP };

        expect(toALOutboundControlRepairHint(control)).toEqual({
            trigger: 'nack',
            requestedByPeerId: 'relay',
            logicalRecipientPeerId: 'leaf',
            orderingTrackKey: 'feed:origin:1',
            missingRanges: [{ from: 2, to: 2 }],
            gapRequestNumber: 1,
            failedPeerIds: []
        });
    });

    it('names no other recipient when the recipient asks for itself, so its NACK and repair request stay one hint', () => {
        const own = toALOutboundControlRepairHint({ type: 'nack', payload: { ...GAP, fromPeerId: 'leaf' } });

        expect(own).not.toHaveProperty('logicalRecipientPeerId');
        expect(own).toEqual(toALOutboundControlRepairHint({
            type: 'repair',
            payload: {
                msgId: 'subject',
                fromPeerId: 'leaf',
                toPeerId: 'origin',
                reason: 'missing-seq',
                observedAtEpochMs: 1,
                orderingKey: 'feed:origin:1',
                expectedSeq: 2,
                missingRanges: [{ from: 2, to: 2 }],
                gapRequestNumber: 1
            }
        }));
    });

    it('names each recipient\'s hint apart, and a recipient\'s own hint by its gap and its request number', () => {
        const forLeaf = toALOutboundControlRepairHint({ type: 'nack', payload: GAP });
        const forOther = toALOutboundControlRepairHint({ type: 'nack', payload: { ...GAP, logicalRecipientPeerId: 'other' } });
        const own = toALOutboundControlRepairHint({ type: 'nack', payload: { ...GAP, fromPeerId: 'leaf' } });

        expect(toALOutboundRepairHintEffectId('subject', forLeaf)).not.toBe(toALOutboundRepairHintEffectId('subject', forOther));
        expect(toALOutboundRepairHintEffectId('subject', own))
            .toBe(toALOutboundEffectId(['repair-hint', 'subject', 'leaf', 'feed:origin:1', '2-2', 1]));
    });

    it('names a request with the next number as another hint, and a request for the whole message by its track alone', () => {
        const first = toALOutboundControlRepairHint({ type: 'nack', payload: GAP });
        const renewal = toALOutboundControlRepairHint({ type: 'nack', payload: { ...GAP, gapRequestNumber: 2 } });
        const whole = toALOutboundControlRepairHint({
            type: 'repair',
            payload: {
                msgId: 'subject',
                fromPeerId: 'leaf',
                toPeerId: 'origin',
                reason: 'retransmit',
                observedAtEpochMs: 1,
                orderingKey: 'feed:origin:1'
            }
        });

        expect(toALOutboundRepairHintEffectId('subject', renewal)).not.toBe(toALOutboundRepairHintEffectId('subject', first));
        expect(toALOutboundRepairHintEffectId('subject', whole))
            .toBe(toALOutboundEffectId(['repair-hint', 'subject', 'leaf', 'feed:origin:1', '']));
    });

    it('does not read a relay\'s terminal NACK for another recipient as one it relays', () => {
        const expired = toALOutboundControlRepairHint({ type: 'nack', payload: { ...GAP, reason: 'expired' } });

        expect(expired).not.toHaveProperty('logicalRecipientPeerId');
    });

    it('round-trips the recipient through the persisted hint', () => {
        const request: ALOutboundRepairHint = {
            trigger: 'nack',
            requestedByPeerId: 'relay',
            logicalRecipientPeerId: 'leaf',
            orderingTrackKey: 'feed:origin:1',
            missingRanges: [{ from: 2, to: 2 }],
            gapRequestNumber: 1,
            failedPeerIds: []
        };

        expect(toPersistedHint(request)).toEqual({ kind: 'repair-hint', msgId: 'subject', request });
    });

    it('round-trips a nack hint\'s gap request number and refuses one that is invalid', () => {
        const request = toALOutboundControlRepairHint({ type: 'nack', payload: { ...GAP, gapRequestNumber: 2 } });

        expect(toPersistedHint(request)).toEqual({ kind: 'repair-hint', msgId: 'subject', request });
        expect(() => toPersistedHint({ ...request, gapRequestNumber: 0 })).toThrow('Persisted AL repair gap request number is invalid');
    });

    it('refuses a hint that names a missing range without a number, as the previous build wrote it, and a number on any other', () => {
        const { gapRequestNumber: _number, ...numberless } = toALOutboundControlRepairHint({ type: 'nack', payload: GAP });
        const repair: ALOutboundRepairHint = { trigger: 'repair', missingRanges: [], failedPeerIds: [], gapRequestNumber: 1 };
        const timeout: ALOutboundRepairHint = { trigger: 'ack-timeout', missingRanges: [], failedPeerIds: ['b'], gapRequestNumber: 1 };
        const refusal = 'Persisted AL repair gap request number is required on a hint that names a missing range and refused on any other';

        expect(() => toPersistedHint(numberless)).toThrow(refusal);
        expect(() => toPersistedHint(repair)).toThrow(refusal);
        expect(() => toPersistedHint(timeout)).toThrow(refusal);
    });

    it('carries no number on the hint of a gap NACK that names no missing range, the contract a rangeless gap NACK has today', () => {
        const { missingRanges: _ranges, ...rangeless } = GAP;
        const hint = toALOutboundControlRepairHint({ type: 'nack', payload: rangeless });

        expect(hint).toMatchObject({ trigger: 'repair', missingRanges: [] });
        expect(hint).not.toHaveProperty('gapRequestNumber');
        expect(toPersistedHint(hint)).toEqual({ kind: 'repair-hint', msgId: 'subject', request: hint });
    });

    it('decodes a persisted hint without a recipient as one whose requester is the recipient', () => {
        const request = toALOutboundControlRepairHint({ type: 'nack', payload: { ...GAP, fromPeerId: 'leaf' } });

        const decoded = toPersistedHint(request);

        expect(decoded).toEqual({ kind: 'repair-hint', msgId: 'subject', request });
        expect(decoded.kind === 'repair-hint' && decoded.request).not.toHaveProperty('logicalRecipientPeerId');
    });
});

describe('the gap attempt identity', () => {
    const request: ALOutboundRepairHint = {
        trigger: 'nack',
        requestedByPeerId: 'leaf',
        orderingTrackKey: 'feed:origin:1',
        missingRanges: [{ from: 2, to: 2 }],
        failedPeerIds: []
    };

    it('names the receiver, the track and the sequence', () => {
        expect(toALOutboundRepairGapAttemptIdentity(request, 'feed:origin:1', 2))
            .toBe(toALOutboundEffectId(['repair-gap', 'leaf', 'feed:origin:1', 2]));
    });

    it('names one attempt for a receiver\'s request whether it reports the gap directly or a relay reports it', () => {
        const relayed = { ...request, requestedByPeerId: 'relay', logicalRecipientPeerId: 'leaf', gapRequestNumber: 1 };

        expect(toALOutboundRepairGapAttemptIdentity(relayed, 'feed:origin:1', 2))
            .toBe(toALOutboundRepairGapAttemptIdentity({ ...request, gapRequestNumber: 1 }, 'feed:origin:1', 2));
    });

    it('names another attempt for another recipient behind the same relay', () => {
        const relayed = { ...request, requestedByPeerId: 'relay', logicalRecipientPeerId: 'leaf' };

        expect(toALOutboundRepairGapAttemptIdentity({ ...relayed, logicalRecipientPeerId: 'member' }, 'feed:origin:1', 2))
            .not.toBe(toALOutboundRepairGapAttemptIdentity(relayed, 'feed:origin:1', 2));
    });

    it('names the request number last, so a request with the same number finds its attempt and the next number is a new one', () => {
        const numbered = { ...request, requestedByPeerId: 'relay', logicalRecipientPeerId: 'member', gapRequestNumber: 1 };

        expect(toALOutboundRepairGapAttemptIdentity(numbered, 'feed:origin:1', 2))
            .toBe(toALOutboundEffectId(['repair-gap', 'member', 'feed:origin:1', 2, 1]));
        expect(toALOutboundRepairGapAttemptIdentity({ ...numbered, gapRequestNumber: 2 }, 'feed:origin:1', 2))
            .toBe(toALOutboundEffectId(['repair-gap', 'member', 'feed:origin:1', 2, 2]));
    });
});

describe('the requester a repair budget counts for', () => {
    it('is the receiver that misses the sequence: a relay\'s recipient, else the peer that asks', () => {
        expect(toALOutboundRepairRequesterKey({ requestedByPeerId: 'leaf' })).toBe(toALOutboundEffectId(['leaf']));
        expect(toALOutboundRepairRequesterKey({ requestedByPeerId: 'relay', logicalRecipientPeerId: 'leaf' }))
            .toBe(toALOutboundRepairRequesterKey({ requestedByPeerId: 'leaf' }));
        expect(toALOutboundRepairRequesterKey({ requestedByPeerId: 'relay', logicalRecipientPeerId: 'other' }))
            .not.toBe(toALOutboundRepairRequesterKey({ requestedByPeerId: 'relay', logicalRecipientPeerId: 'leaf' }));
        expect(toALOutboundRepairRequesterKey({})).toBe(toALOutboundEffectId(['-']));
    });
});
