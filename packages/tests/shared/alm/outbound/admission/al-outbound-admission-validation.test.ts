import { describe, expect, it } from 'vitest';

import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import type { ALOutboundPendingAckSnapshot } from '@shared/alm/al-runtime-state-snapshots.ts';
import {
    decodeALOutboundPendingAck,
    decodeALOutboundRepairAttempt
} from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';

const ROW: ALOutboundPendingAckSnapshot = {
    msgId: 'message',
    mode: 'receiver',
    expectedPeerIds: ['r1', 'r2'],
    ackedPeerIds: ['r1'],
    outsideAudiencePeerIds: ['r2'],
    refusedPeers: [],
    timeoutMs: 2_000,
    maxAttempts: 3,
    attempts: 0,
    deadlineAtMs: 3_000,
    firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
};

describe('persisted outbound receipt row', () => {
    it('decodes a row that lists the recipients outside the audience', () => {
        expect(decodeALOutboundPendingAck(structuredClone(ROW), 'message')).toEqual(ROW);
    });

    it('refuses a row written before the outside-audience list existed', () => {
        const { outsideAudiencePeerIds: _omitted, ...earlierRow } = ROW;

        expect(() => decodeALOutboundPendingAck(earlierRow, 'message')).toThrow(TypeError);
    });

    it('refuses a row whose outside-audience list repeats a recipient', () => {
        expect(() => decodeALOutboundPendingAck({ ...ROW, outsideAudiencePeerIds: ['r2', 'r2'] }, 'message'))
            .toThrow(TypeError);
    });

    it('decodes a row that lists refused peers with their reasons, in the order admitted', () => {
        const refused = {
            ...ROW,
            expectedPeerIds: ['r1', 'r2', 'r3', 'r4'],
            refusedPeers: [{ peerId: 'r4', reason: 'stale' }, { peerId: 'r3', reason: 'expired' }]
        } as const;

        expect(decodeALOutboundPendingAck(structuredClone(refused), 'message')).toEqual(refused);
    });

    // A row written before the deploy that added the refused list: no migration, and no reader of the old shape.
    it('refuses a row written before the refused list existed as a corrupt row', () => {
        const { refusedPeers: _omitted, ...earlierRow } = ROW;

        expect(() => decodeALOutboundPendingAck(earlierRow, 'message')).toThrow(TypeError);
    });

    it.each([
        { label: 'repeats a peer', refusedPeers: [{ peerId: 'r2', reason: 'expired' }, { peerId: 'r2', reason: 'stale' }] },
        { label: 'records a reason that refuses nothing', refusedPeers: [{ peerId: 'r2', reason: 'gap' }] },
        { label: 'records an outside-audience answer', refusedPeers: [{ peerId: 'r2', reason: 'not-subscribed' }] },
        { label: 'names no peer', refusedPeers: [{ peerId: '', reason: 'expired' }] },
        { label: 'carries another field', refusedPeers: [{ peerId: 'r2', reason: 'expired', atMs: 1 }] },
        { label: 'is no list', refusedPeers: { r2: 'expired' } }
    ])('refuses a refused list that $label', ({ refusedPeers }) => {
        expect(() => decodeALOutboundPendingAck({ ...ROW, refusedPeers }, 'message')).toThrow(TypeError);
    });

    it('decodes a row that names the attempt its first deadline waits for, and one a server\'s receipt opened', () => {
        const opened = { ...ROW, firstAttempt: null };

        expect(decodeALOutboundPendingAck(structuredClone(ROW), 'message')).toEqual(ROW);
        expect(decodeALOutboundPendingAck(structuredClone(opened), 'message')).toEqual(opened);
    });

    // A timed row written before the receipt named its first attempt: no migration, and no reader of the old shape.
    it('refuses a row that does not say which attempt its first deadline waits for as a corrupt row', () => {
        const { firstAttempt: _omitted, ...earlierRow } = ROW;

        expect(() => decodeALOutboundPendingAck(earlierRow, 'message')).toThrow(TypeError);
    });

    it.each([
        { label: 'an empty attempt identity', firstAttempt: { attemptIdentity: '', phase: 'immediate' } },
        { label: 'a phase no dispatch has', firstAttempt: { attemptIdentity: 'initial', phase: 'later' } },
        { label: 'an attempt that is no record', firstAttempt: 'initial' }
    ])('refuses a first attempt with $label', ({ firstAttempt }) => {
        expect(() => decodeALOutboundPendingAck({ ...ROW, firstAttempt }, 'message')).toThrow(TypeError);
    });
});

describe('persisted outbound repair-attempt row', () => {
    const requesters = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`peer-${index}`, 1]));

    it('decodes each requester\'s count', () => {
        const row = { msgId: 'message', attemptsByRequester: { 'peer-1': 2, 'relay:member': 0 } };

        expect(decodeALOutboundRepairAttempt(structuredClone(row), 'message')).toEqual(row);
        expect(
            decodeALOutboundRepairAttempt({ msgId: 'message', attemptsByRequester: requesters(AL_MESSAGE_RESOURCE_LIMITS.collectionEntries) }, 'message')
                .attemptsByRequester
        )
            .toEqual(requesters(AL_MESSAGE_RESOURCE_LIMITS.collectionEntries));
    });

    it.each([
        { label: 'the one count a row held before it counted per requester', value: { msgId: 'message', attempts: 1 } },
        { label: 'that count beside the requesters', value: { msgId: 'message', attempts: 1, attemptsByRequester: {} } },
        { label: 'a negative count', value: { msgId: 'message', attemptsByRequester: { 'peer-1': -1 } } },
        { label: 'a fractional count', value: { msgId: 'message', attemptsByRequester: { 'peer-1': 0.5 } } },
        { label: 'an empty requester', value: { msgId: 'message', attemptsByRequester: { '': 1 } } },
        { label: 'a list of counts', value: { msgId: 'message', attemptsByRequester: [1] } },
        {
            label: 'more requesters than the collection limit',
            value: { msgId: 'message', attemptsByRequester: requesters(AL_MESSAGE_RESOURCE_LIMITS.collectionEntries + 1) }
        },
        { label: 'another message\'s row', value: { msgId: 'other', attemptsByRequester: {} } }
    ])('refuses $label', ({ value }) => {
        expect(() => decodeALOutboundRepairAttempt(value, 'message')).toThrow(TypeError);
    });
});
