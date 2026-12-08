import {
    describe,
    expect,
    it
} from 'vitest';

import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    AL_CONTROL_ACK_TYPE_ID,
    AL_CONTROL_NACK_TYPE_ID,
    AL_CONTROL_ORDERING_REPORT_TYPE_ID,
    AL_CONTROL_RECEIPT_TYPE_ID,
    AL_CONTROL_REPAIR_TYPE_ID,
    isALControlTypeId
} from '@shared/al-contracts/al-control-type-ids.ts';
import { decodeALNackPayload, decodeALRepairPayload } from '@shared/al-contracts/al-control-value-codec.ts';
import {
    decodeALControlMessage,
    decodeALPeerControlMessage,
    newALAckControlMessage,
    newALNackControlMessage,
    newALRepairControlMessage,
    newALServerControlMessage,
    parseALControlMessage,
    prepareALNackControlMessage,
    type ALAckPayload,
    type ALControlPayload,
    type ALNackPayload,
    type ALOrderingReportPayload,
    type ALReceiptPayload,
    type ALRepairPayload
} from '@shared/al-contracts/al-control.ts';
import {
    AL_GAP_NACK_RELAY_HOP_LIMIT,
    AL_MESSAGE_RESOURCE_LIMITS,
    computeALGapNackRelayHops
} from '@shared/al-contracts/al-message-resource-limits.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../al-control-test-payloads.ts';

const ack: ALAckPayload = toTestALAckPayload({
    ackedMsgId: 'msg-1',
    fromPeerId: 'sender',
    toPeerId: 'receiver',
    originPeerId: 'receiver',
    logicalRecipientPeerId: 'sender',
    status: 'delivered',
    observedAtEpochMs: 12,
    carrier: 'ws'
});
const nack: ALNackPayload = toTestALNackPayload({
    msgId: 'msg-1',
    fromPeerId: 'sender',
    logicalRecipientPeerId: 'sender',
    toPeerId: 'receiver',
    reason: 'resync-required',
    observedAtEpochMs: 13,
    orderingKey: 'track',
    expectedSeq: 2,
    missingRanges: []
});
const repair: ALRepairPayload = {
    msgId: 'msg-1',
    fromPeerId: 'sender',
    toPeerId: 'receiver',
    reason: 'resync',
    observedAtEpochMs: 14,
    orderingKey: 'track',
    expectedSeq: 2,
    missingRanges: []
};
const receipt: ALReceiptPayload = {
    msgId: 'msg-1',
    originPeerId: 'origin',
    expectedRecipientPeerIds: ['recipient-b', 'recipient-c'],
    confirmedRecipientPeerIds: ['recipient-b'],
    outsideAudienceRecipientPeerIds: [],
    snapshotVersion: 7,
    phase: 'complete',
    observedAtEpochMs: 15
};
const orderingReport: ALOrderingReportPayload = {
    msgId: 'msg-1',
    originPeerId: 'origin',
    orderingKey: 'track',
    seq: 4,
    audiencePeerIds: ['recipient-b', 'recipient-c', 'recipient-d'],
    droppedPeerIds: ['recipient-d'],
    observedAtEpochMs: 16
};
const controlId: ALMessage['id'] = {
    v: 4,
    msgId: 'control-1',
    ts: 11,
    senderId: 'sender',
    traceId: 'trace-al-control'
};

const GAP_NACK_FIELDS = {
    msgId: 'm',
    fromPeerId: 'b',
    toPeerId: 'a',
    logicalRecipientPeerId: 'b',
    originPeerId: 'a',
    reason: 'gap',
    observedAtEpochMs: 1,
    orderingKey: 'k',
    expectedSeq: 1,
    missingRanges: [{ from: 1, to: 1 }],
    gapRequestNumber: 1,
    relayHopsLeft: AL_GAP_NACK_RELAY_HOP_LIMIT,
    proof: null
} as const;
const MISSING_SEQ_FIELDS: ALRepairPayload = {
    msgId: 'm',
    fromPeerId: 'b',
    toPeerId: 'a',
    reason: 'missing-seq',
    observedAtEpochMs: 1,
    orderingKey: 'k',
    expectedSeq: 1,
    missingRanges: [{ from: 1, to: 1 }],
    gapRequestNumber: 1
};

describe('AL control message codec', () => {
    it('names the v3 acknowledgement, the v5 NACK, the v3 repair, the v1 receipt and the v1 ordering report as the five supported control ids', () => {
        expect(AL_CONTROL_ACK_TYPE_ID).toBe('al.control.ack.v3');
        expect(AL_CONTROL_RECEIPT_TYPE_ID).toBe('al.control.receipt.v1');
        expect(AL_CONTROL_ORDERING_REPORT_TYPE_ID).toBe('al.control.ordering-report.v1');
        expect([
            'al.control.ack.v3',
            'al.control.nack.v5',
            'al.control.repair.v3',
            'al.control.receipt.v1',
            'al.control.ordering-report.v1'
        ].every(isALControlTypeId)).toBe(true);
        expect(['al.control.ack.v1', 'al.control.nack.v1', 'al.control.repair.v1', 'al.control.ack.v2', 'al.control.nack.v2']
            .some(isALControlTypeId)).toBe(false);
    });

    it('refuses the control ids it replaced', () => {
        expect(AL_CONTROL_NACK_TYPE_ID).toBe('al.control.nack.v5');
        expect(AL_CONTROL_REPAIR_TYPE_ID).toBe('al.control.repair.v3');
        expect(isALControlTypeId('al.control.nack.v3')).toBe(false);
        expect(isALControlTypeId('al.control.nack.v4')).toBe(false);
        expect(isALControlTypeId('al.control.repair.v2')).toBe(false);
    });

    it('requires a gap request number on a gap NACK and refuses one on any other reason', () => {
        const gap = {
            msgId: 'm',
            fromPeerId: 'b',
            toPeerId: 'a',
            logicalRecipientPeerId: 'b',
            originPeerId: 'a',
            reason: 'gap',
            observedAtEpochMs: 1,
            orderingKey: 'k',
            expectedSeq: 1,
            missingRanges: [{ from: 1, to: 1 }],
            relayHopsLeft: AL_GAP_NACK_RELAY_HOP_LIMIT,
            proof: null
        };
        expect(() => decodeALNackPayload(gap)).toThrow(
            'NACK gap request number is required on a gap and refused on any other reason'
        );
        expect(() => decodeALNackPayload({ ...gap, reason: 'expired', gapRequestNumber: 1 })).toThrow(
            'NACK gap request number is required on a gap and refused on any other reason'
        );
        expect(() => decodeALNackPayload({ ...gap, gapRequestNumber: 0 })).toThrow('NACK gap request number is invalid');
        expect(() => decodeALNackPayload({ ...gap, gapRequestNumber: 1.5 })).toThrow('NACK gap request number is invalid');
        expect(decodeALNackPayload({ ...gap, gapRequestNumber: 2 }).gapRequestNumber).toBe(2);
        const { relayHopsLeft: _hops, ...ungranted } = gap;
        expect(decodeALNackPayload({ ...ungranted, reason: 'expired' })).not.toHaveProperty('gapRequestNumber');
    });

    it('requires a relay hop count on a gap NACK, from none left to the relay hop limit, and refuses one on any other reason', () => {
        const { relayHopsLeft: _hops, ...unbounded } = GAP_NACK_FIELDS;
        const { gapRequestNumber: _number, ...expired } = { ...GAP_NACK_FIELDS, reason: 'expired' } as const;

        expect(AL_GAP_NACK_RELAY_HOP_LIMIT).toBe(AL_MESSAGE_RESOURCE_LIMITS.collectionEntries - 1);
        expect(() => decodeALNackPayload(unbounded)).toThrow(
            'NACK relay hop count is required on a gap and refused on any other reason'
        );
        expect(() => decodeALNackPayload(expired)).toThrow(
            'NACK relay hop count is required on a gap and refused on any other reason'
        );
        expect(decodeALNackPayload({ ...GAP_NACK_FIELDS, relayHopsLeft: 0 }).relayHopsLeft).toBe(0);
        expect(decodeALNackPayload(GAP_NACK_FIELDS).relayHopsLeft).toBe(AL_GAP_NACK_RELAY_HOP_LIMIT);
        const { relayHopsLeft: _expiredHops, ...expiredUnbounded } = expired;
        expect(decodeALNackPayload(expiredUnbounded)).not.toHaveProperty('relayHopsLeft');
    });

    it.each([[8, 7], [2, 1], [1, 0], [0, 0], [AL_GAP_NACK_RELAY_HOP_LIMIT + 1, AL_GAP_NACK_RELAY_HOP_LIMIT], [1_000, AL_GAP_NACK_RELAY_HOP_LIMIT]])(
        'grants a gap NACK in a room of %i live sessions %i relay hops: one fewer, and never above the wire limit',
        (liveSessionCount, relayHops) => {
            expect(computeALGapNackRelayHops(liveSessionCount)).toBe(relayHops);
        }
    );

    it.each([-1, 1.5, AL_GAP_NACK_RELAY_HOP_LIMIT + 1, '1', null])('refuses a gap NACK with %s relay hops left as invalid', (relayHopsLeft) => {
        expect(() => decodeALNackPayload({ ...GAP_NACK_FIELDS, relayHopsLeft })).toThrow('NACK relay hop count is invalid');
    });

    it('requires a gap request number on a missing-seq repair request and refuses one on any other reason', () => {
        const missing = {
            msgId: 'm',
            fromPeerId: 'b',
            toPeerId: 'a',
            reason: 'missing-seq',
            observedAtEpochMs: 1,
            orderingKey: 'k',
            expectedSeq: 1,
            missingRanges: [{ from: 1, to: 1 }]
        };
        expect(() => decodeALRepairPayload(missing)).toThrow(
            'Repair gap request number is required on a missing-seq request and refused on any other reason'
        );
        expect(() => decodeALRepairPayload({ ...missing, reason: 'retransmit', missingRanges: [], gapRequestNumber: 1 })).toThrow(
            'Repair gap request number is required on a missing-seq request and refused on any other reason'
        );
        expect(() => decodeALRepairPayload({ ...missing, gapRequestNumber: 0 })).toThrow('Repair gap request number is invalid');
        expect(decodeALRepairPayload({ ...missing, gapRequestNumber: 2 }).gapRequestNumber).toBe(2);
        expect(decodeALRepairPayload({ ...missing, reason: 'retransmit', missingRanges: [] }))
            .not.toHaveProperty('gapRequestNumber');
    });

    it.each([-1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1, '1', null])('refuses a gap NACK numbered %s as invalid', (gapRequestNumber) => {
        expect(() => decodeALNackPayload({ ...GAP_NACK_FIELDS, gapRequestNumber })).toThrow('NACK gap request number is invalid');
    });

    it.each([-1, 0, 1.5, Number.MAX_SAFE_INTEGER + 1, '1', null])('refuses a missing-seq request numbered %s as invalid', (gapRequestNumber) => {
        expect(() => decodeALRepairPayload({ ...MISSING_SEQ_FIELDS, gapRequestNumber })).toThrow('Repair gap request number is invalid');
    });

    it.each([['absent', {}], ['empty', { missingRanges: [] }]] as const)(
        'refuses a missing-seq request whose missing ranges are %s',
        (_label, ranges) => {
            const { missingRanges: _ranges, ...missingSeq } = MISSING_SEQ_FIELDS;

            expect(() => decodeALRepairPayload({ ...missingSeq, ...ranges })).toThrow(
                'Repair missing ranges are required on a missing-seq request and refused on any other reason'
            );
        }
    );

    it.each([['absent', {}], ['empty', { missingRanges: [] }]] as const)(
        'refuses a gap NACK whose missing ranges are %s, as a payload and as a whole control',
        (_label, ranges) => {
            const { missingRanges: _ranges, ...gap } = GAP_NACK_FIELDS;
            const rangeless = { ...gap, ...ranges };

            expect(() => decodeALNackPayload(rangeless)).toThrow('NACK missing ranges are required on a gap');
            expect(decodeALControlMessage(controlMessageWithResource(AL_CONTROL_NACK_TYPE_ID, JSON.stringify(rangeless))).left)
                .toMatchObject({ code: 'malformed' });
        }
    );

    it.each(['retransmit', 'resync'] as const)('refuses a %s request that names a missing range', (reason) => {
        const { gapRequestNumber: _number, ...request } = MISSING_SEQ_FIELDS;

        expect(() => decodeALRepairPayload({ ...request, reason }))
            .toThrow('Repair missing ranges are required on a missing-seq request and refused on any other reason');
        expect(decodeALRepairPayload({ ...request, reason, missingRanges: [] }).missingRanges).toEqual([]);
    });

    it('keeps the missing ranges a NACK of another reason names, as the WS server states them for an expired copy on a gapped track', () => {
        const { gapRequestNumber: _number, relayHopsLeft: _hops, ...expired } = GAP_NACK_FIELDS;

        expect(decodeALNackPayload({ ...expired, reason: 'expired' }).missingRanges).toEqual([{ from: 1, to: 1 }]);
    });

    it.each(
        [
            ['al.control.nack.v3', newALNackControlMessage(controlId, { ...GAP_NACK_FIELDS, fromPeerId: 'sender', logicalRecipientPeerId: 'sender' })],
            ['al.control.nack.v4', newALNackControlMessage(controlId, { ...GAP_NACK_FIELDS, fromPeerId: 'sender', logicalRecipientPeerId: 'sender' })],
            ['al.control.repair.v2', newALRepairControlMessage(controlId, { ...MISSING_SEQ_FIELDS, fromPeerId: 'sender' })]
        ] as const
    )('refuses a whole %s control unsupported', (typeId, current) => {
        const retired = { ...current, payload: { ...current.payload, typeId } };

        expect(decodeALControlMessage(retired).left).toMatchObject({ code: 'unsupported' });
    });

    it('refuses an al.control.ack.v2 and an al.control.nack.v2 control unsupported', () => {
        const ackV3 = newALAckControlMessage(controlId, ack);
        const nackV3 = newALNackControlMessage(controlId, nack);
        const ackV2 = { ...ackV3, payload: { ...ackV3.payload, typeId: 'al.control.ack.v2' } };
        const nackV2 = { ...nackV3, payload: { ...nackV3.payload, typeId: 'al.control.nack.v2' } };

        expect(decodeALControlMessage(ackV2).left?.code).toBe('unsupported');
        expect(decodeALControlMessage(nackV2).left?.code).toBe('unsupported');
    });

    it.each([
        ['acknowledgement', newALAckControlMessage(controlId, ack), 'al.control.ack.v1'],
        ['NACK', newALNackControlMessage(controlId, nack), 'al.control.nack.v1'],
        ['repair', newALRepairControlMessage(controlId, repair), 'al.control.repair.v1']
    ])('refuses a v1 %s as unsupported', (_label, v2, v1TypeId) => {
        const v1 = { ...v2, payload: { ...v2.payload, typeId: v1TypeId } };
        expect(decodeALControlMessage(v1).left).toMatchObject({ code: 'unsupported' });
    });

    it.each(['originPeerId', 'logicalRecipientPeerId', 'proof'] as const)('requires a v3 acknowledgement to name its %s', (field) => {
        const { [field]: _omitted, ...partial } = ack;
        expect(() => parseALControlMessage(controlMessageWithResource(AL_CONTROL_ACK_TYPE_ID, JSON.stringify(partial))))
            .toThrow(TypeError);
    });

    it('round-trips a v3 acknowledgement with a null proof, and one that carries a proof', () => {
        const message = newALAckControlMessage(controlId, ack);
        const signed: ALAckPayload = { ...ack, proof: { alg: 'ES256', keyId: 'K'.repeat(42) + 'A', signature: 's'.repeat(85) + 'A' } };

        expect(message.payload.typeId).toBe('al.control.ack.v3');
        expect(ack.proof).toBeNull();
        expect(decodeALControlMessage(message).right).toEqual({ type: 'ack', payload: ack });
        expect(decodeALControlMessage(newALAckControlMessage(controlId, signed)).right)
            .toEqual({ type: 'ack', payload: signed });
    });

    it('round-trips a receipt addressed and routed to its origin', () => {
        const message = newALServerControlMessage({ ...controlId, senderId: 'server' }, { type: 'receipt', payload: receipt });
        expect(message.payload.typeId).toBe('al.control.receipt.v1');
        expect(message.targets).toEqual({ mode: 'unicast', toPeerId: 'origin' });
        expect(message.route).toMatchObject({ topicId: 'al-control', resourceId: 'msg-1', contextId: 'origin' });
        expect(message.qos).toEqual({
            delivery: { algo: 'best-effort' },
            durability: { algo: 'volatile' },
            ack: { algo: 'none', opts: { timeoutMs: 250 } }
        });
        expect(decodeALControlMessage(message).right).toEqual({ type: 'receipt', payload: receipt });
    });

    it.each([
        ['missing field', JSON.stringify({ ...receipt, snapshotVersion: undefined })],
        ['extra field', JSON.stringify({ ...receipt, extra: true })],
        ['unknown phase', JSON.stringify({ ...receipt, phase: 'pending' })],
        ['non-identifier recipient', JSON.stringify({ ...receipt, confirmedRecipientPeerIds: [''] })]
    ])('rejects a receipt with %s', (_label, resource) => {
        expect(() => parseALControlMessage(controlMessageWithResource(AL_CONTROL_RECEIPT_TYPE_ID, resource)))
            .toThrow(TypeError);
    });

    it('refuses a receipt whose unicast target is not its origin', () => {
        const valid = newALServerControlMessage(controlId, { type: 'receipt', payload: receipt });
        expect(decodeALControlMessage({ ...valid, targets: { mode: 'unicast', toPeerId: 'other' } }).left)
            .toMatchObject({ code: 'malformed' });
    });

    it('round-trips an ordering report addressed and routed to its origin', () => {
        const message = newALServerControlMessage({ ...controlId, senderId: 'server' }, { type: 'ordering-report', payload: orderingReport });

        expect(message.payload.typeId).toBe('al.control.ordering-report.v1');
        expect(message.targets).toEqual({ mode: 'unicast', toPeerId: 'origin' });
        expect(message.route).toMatchObject({ topicId: 'al-control', resourceId: 'msg-1', contextId: 'origin' });
        expect(decodeALControlMessage(message).right).toEqual({ type: 'ordering-report', payload: orderingReport });
    });

    it.each([
        ['missing field', JSON.stringify({ ...orderingReport, droppedPeerIds: undefined })],
        ['extra field', JSON.stringify({ ...orderingReport, extra: true })],
        ['sequence of 0', JSON.stringify({ ...orderingReport, seq: 0 })],
        ['empty ordering key', JSON.stringify({ ...orderingReport, orderingKey: '' })],
        ['non-identifier audience member', JSON.stringify({ ...orderingReport, audiencePeerIds: [''] })],
        ['dropped session outside its audience', JSON.stringify({ ...orderingReport, droppedPeerIds: ['recipient-e'] })]
    ])('rejects an ordering report with %s', (_label, resource) => {
        expect(() => parseALControlMessage(controlMessageWithResource(AL_CONTROL_ORDERING_REPORT_TYPE_ID, resource)))
            .toThrow(TypeError);
    });

    it('refuses an ordering report as a peer control: it is the server\'s word and travels apart', () => {
        const message = newALServerControlMessage({ ...controlId, senderId: 'server' }, { type: 'ordering-report', payload: orderingReport });

        expect(decodeALPeerControlMessage(message).left).toMatchObject({ code: 'unsupported' });
    });

    it('round-trips bounded payloads through the shared decoder', () => {
        expect(parseALControlMessage(newALAckControlMessage(controlId, ack)))
            .toEqual({ type: 'ack', payload: ack });
        expect(parseALControlMessage(newALNackControlMessage(controlId, nack)))
            .toEqual({ type: 'nack', payload: nack });
        expect(parseALControlMessage(newALRepairControlMessage(controlId, repair)))
            .toEqual({ type: 'repair', payload: repair });
    });

    it.each(['membership-fenced', 'held-by-other', 'unsupported', 'no-publish-grant'] as const)(
        'round-trips a %s NACK and refuses a reason outside the vocabulary',
        (reason) => {
            const refusal: ALNackPayload = toTestALNackPayload({
                msgId: 'msg-1',
                fromPeerId: 'sender',
                logicalRecipientPeerId: 'sender',
                toPeerId: 'receiver',
                reason,
                observedAtEpochMs: 13
            });
            const message = newALNackControlMessage(controlId, refusal);
            const unknownReason = controlMessageWithResource(
                AL_CONTROL_NACK_TYPE_ID,
                JSON.stringify({ ...refusal, reason: 'fenced' })
            );

            expect(parseALControlMessage(message)).toEqual({ type: 'nack', payload: refusal });
            expect(decodeALControlMessage(unknownReason).left).toMatchObject({ code: 'malformed' });
        }
    );

    it.each([
        newALAckControlMessage(controlId, ack),
        newALNackControlMessage(controlId, nack),
        newALRepairControlMessage(controlId, repair)
    ])(
        'makes control delivery volatile and non-recursive',
        (msg) => {
            expect(msg.qos).toEqual({
                delivery: { algo: 'best-effort' },
                durability: { algo: 'volatile' },
                ack: { algo: 'none', opts: { timeoutMs: 250 } }
            });
        }
    );

    it.each([128, 129, 600])('keeps a full %i-character referenced message ID behind bounded control routes', (length) => {
        const msgId = 'm'.repeat(length);
        const orderingKey = 'stream:'.repeat(40);
        const controls = [
            newALAckControlMessage(controlId, { ...ack, ackedMsgId: msgId }),
            newALNackControlMessage(controlId, { ...nack, msgId, orderingKey }),
            newALRepairControlMessage(controlId, { ...repair, msgId, orderingKey })
        ];
        for (const control of controls) {
            expect(control.route.resourceId.length).toBeLessThanOrEqual(AL_MESSAGE_RESOURCE_LIMITS.routeIdCharacters);
            const decoded = decodeALControlMessage(control);
            expect(decoded.left).toBeUndefined();
            expect(decoded.right?.payload).toMatchObject(decoded.right?.type === 'ack' ? { ackedMsgId: msgId } : { msgId, orderingKey });
        }
    });

    it('returns advisory size rejection while strict NACK construction still throws', () => {
        for (const msgId of ['m'.repeat(65536), '"'.repeat(32700)]) {
            const payload = { ...nack, msgId };
            expect(prepareALNackControlMessage(controlId, payload).left?.code).toBe('oversized');
            expect(() => newALNackControlMessage(controlId, payload)).toThrow(TypeError);
        }
        expect(prepareALNackControlMessage(controlId, nack).right).toEqual(newALNackControlMessage(controlId, nack));
    });

    it('bounds advisory receivers without weakening strict receiver or trusted sender invariants', () => {
        const receiver = 'p'.repeat(129);
        expect(prepareALNackControlMessage(controlId, { ...nack, toPeerId: receiver }).left?.code).toBe('oversized');
        expect(() => newALNackControlMessage(controlId, { ...nack, toPeerId: receiver })).toThrow(TypeError);
        expect(() => prepareALNackControlMessage(controlId, { ...nack, fromPeerId: receiver })).toThrow(TypeError);
        expect(() => prepareALNackControlMessage(controlId, { ...nack, toPeerId: '' })).toThrow(TypeError);
        const boundary = { ...nack, toPeerId: 'p'.repeat(128) };
        expect(prepareALNackControlMessage(controlId, boundary).right).toEqual(newALNackControlMessage(controlId, boundary));
    });

    it('surfaces malformed advisory payload and clock invariants', () => {
        expect(() => prepareALNackControlMessage(controlId, { ...nack, observedAtEpochMs: Number.NaN })).toThrow(TypeError);
        expect(() => prepareALNackControlMessage({ ...controlId, ts: Number.NaN }, nack)).toThrow(TypeError);
        expect(() => prepareALNackControlMessage({ ...controlId, senderId: 'other' }, nack)).toThrow(TypeError);
    });

    it('returns undefined for application messages and unknown control type identifiers', () => {
        expect(parseALControlMessage(controlMessage('application.event.v1', ack))).toBeUndefined();
        expect(parseALControlMessage(controlMessage('al.control.future.v2', ack))).toBeUndefined();
    });

    it('rejects unsupported control identifiers before runtime state is touched', () => {
        expect(decodeALControlMessage(controlMessage('al.control.future.v2', ack)).left)
            .toMatchObject({ code: 'unsupported' });
    });

    it('checks payload and envelope consistency without making runtime authorization decisions', () => {
        const valid = newALAckControlMessage(controlId, ack);
        expect(decodeALControlMessage(valid).right).toEqual({ type: 'ack', payload: ack });
        expect(
            decodeALControlMessage({
                ...valid,
                payload: { ...valid.payload, resource: JSON.stringify({ ...ack, fromPeerId: 'other' }) }
            }).left
        ).toMatchObject({ code: 'malformed' });
        expect(
            decodeALControlMessage({
                ...valid,
                targets: { mode: 'unicast', toPeerId: 'other' }
            }).left
        ).toMatchObject({ code: 'malformed' });
        expect(
            decodeALControlMessage({
                ...valid,
                route: { ...valid.route, resourceId: 'other' }
            }).left
        ).toMatchObject({ code: 'malformed' });
    });

    it('rejects control messages that request acknowledgements or durable retries', () => {
        const valid = newALAckControlMessage(controlId, ack);
        expect(
            decodeALControlMessage({
                ...valid,
                delivery: { reliability: 'best-effort', ack: 'receiver' }
            }).left
        ).toMatchObject({ code: 'malformed' });
        expect(
            decodeALControlMessage({
                ...valid,
                qos: {
                    ...valid.qos,
                    delivery: { algo: 'at-least-once' },
                    durability: { algo: 'local-outbox' },
                    retry: { algo: 'exp-backoff', opts: { maxAttempts: 3 } }
                }
            }).left
        ).toMatchObject({ code: 'malformed' });
    });

    it.each([
        ['malformed JSON', '{'],
        ['missing field', JSON.stringify({ ...ack, status: undefined })],
        ['extra field', JSON.stringify({ ...ack, extra: true })],
        ['unknown status', JSON.stringify({ ...ack, status: 'unknown' })],
        ['unsafe timestamp', JSON.stringify({ ...ack, observedAtEpochMs: Number.MAX_SAFE_INTEGER + 1 })]
    ])('rejects a known control type with %s', (_label, resource) => {
        expect(() => parseALControlMessage(controlMessageWithResource(AL_CONTROL_ACK_TYPE_ID, resource)))
            .toThrow(TypeError);
    });

    it('bounds peer identities, ordering collections, and serialized payload bytes', () => {
        expect(() =>
            parseALControlMessage(controlMessage(AL_CONTROL_ACK_TYPE_ID, {
                ...ack,
                fromPeerId: 'p'.repeat(AL_MESSAGE_RESOURCE_LIMITS.routeIdCharacters + 1)
            }))
        ).toThrow(TypeError);

        const rangeAtCap = (_: undefined, index: number) => ({ from: index * 2, to: index * 2 });
        const rangesAtCap = Array.from({ length: AL_MESSAGE_RESOURCE_LIMITS.repairRanges }, rangeAtCap);
        expect(parseALControlMessage(controlMessage(AL_CONTROL_NACK_TYPE_ID, { ...nack, missingRanges: rangesAtCap })))
            .toEqual({ type: 'nack', payload: { ...nack, missingRanges: rangesAtCap } });
        expect(() =>
            parseALControlMessage(controlMessage(AL_CONTROL_NACK_TYPE_ID, {
                ...nack,
                missingRanges: Array.from({ length: AL_MESSAGE_RESOURCE_LIMITS.repairRanges + 1 }, rangeAtCap)
            }))
        ).toThrow(TypeError);

        expect(() =>
            parseALControlMessage(controlMessageWithResource(
                AL_CONTROL_REPAIR_TYPE_ID,
                ' '.repeat(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes + 1)
            ))
        ).toThrow(TypeError);
    });

    it.each([
        ['an inverted range', [{ from: 3, to: 2 }]],
        ['a fractional bound', [{ from: 1, to: 1.5 }]],
        ['a negative bound', [{ from: -1, to: 1 }]],
        ['overlapping ranges', [{ from: 1, to: 3 }, { from: 3, to: 4 }]],
        ['unsorted ranges', [{ from: 4, to: 4 }, { from: 1, to: 2 }]],
        ['a bare sequence list', [2, 3]]
    ])('rejects a repair whose missing ranges hold %s', (_label, missingRanges) => {
        const resource = JSON.stringify({ ...repair, missingRanges });
        expect(() => parseALControlMessage(controlMessageWithResource(AL_CONTROL_REPAIR_TYPE_ID, resource)))
            .toThrow(TypeError);
    });
});

function controlMessage(typeId: string, payload: ALControlPayload): ALMessage {
    return controlMessageWithResource(typeId, JSON.stringify(payload));
}

function controlMessageWithResource(typeId: string, resource: string): ALMessage {
    return {
        ...newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: { topicId: 'al-control', resourceId: 'msg-1', contextId: 'sender:receiver' },
                toPeerId: 'receiver',
                typeId,
                resource: null
            }
        ),
        payload: { typeId, contentType: 'application/json', resource }
    };
}
