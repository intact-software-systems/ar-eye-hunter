import { describe, expect, it, onTestFinished } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import type { ALOutboundControlAdmissionResult } from '@shared/alm/outbound/control/read-al-outbound-recipient-proof.ts';
import { createInMemoryALReceiptRecordStores, type ALReceiptRecordStores } from '@shared/alm/receipt-record/al-receipt-record-stores.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { WsQueueBoxServerReceiptAggregation } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts';
import { WsQueueBoxServerReceiptLosses } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts';

import { toTestALAckPayload } from '../../al-control-test-payloads.ts';

const IDENTITY_CONFLICT: ALOutboundControlAdmissionResult = {
    kind: 'rejected',
    reason: 'Another control holds the identity of control nack-b from b',
    senderNack: 'identity-conflict'
};

/** A control the record does not count reaches the server's own outbound owner; the owner's answer comes back. */
describe('the server\'s outbound owner answering a control the receipt aggregation routes to it', () => {
    it('carries the owner\'s identity-conflict refusal of an ACK whose receipt has no head back to the caller', async () => {
        const fixture = createOwnerAnswerAggregation(IDENTITY_CONFLICT, 'none');

        // `b`'s own word about the server's publication: no head and no pending row, so the outbound owner judges it.
        expect(await fixture.aggregation.acceptControlMessage(ownAck())).toEqual(IDENTITY_CONFLICT);
        expect(fixture.ownerControls).toEqual([ownAck()]);
    });

    it('counts no outside confirmation for an outside-audience NACK the owner refuses as an identity conflict', async () => {
        const fixture = createOwnerAnswerAggregation(IDENTITY_CONFLICT, 'b-outside');

        expect(await fixture.aggregation.acceptControlMessage(outsideAudienceNack())).toEqual(IDENTITY_CONFLICT);
        expect(readRecordKeys(fixture.recordStores)).toEqual([]);
    });

    it('counts the outside confirmation of an outside-audience NACK the owner admits', async () => {
        const fixture = createOwnerAnswerAggregation({ kind: 'committed' }, 'b-outside');

        expect(await fixture.aggregation.acceptControlMessage(outsideAudienceNack())).toEqual({ kind: 'committed' });
        expect(readRecordKeys(fixture.recordStores)).not.toEqual([]);
    });
});

interface OwnerAnswerAggregation {
    readonly aggregation: WsQueueBoxServerReceiptAggregation;
    readonly ownerControls: readonly ALMessage[];
    readonly recordStores: ALReceiptRecordStores;
}

/**
 * The server's aggregation over a record that holds no head, whose outbound owner answers every control `ownerAnswer`.
 * `b-outside`: the server's pending row of `delta-1` places `b` outside the audience; `none`: the server holds no row.
 */
function createOwnerAnswerAggregation(
    ownerAnswer: ALOutboundControlAdmissionResult,
    ownPending: 'b-outside' | 'none'
): OwnerAnswerAggregation {
    const nowMs = 1_000;
    const engine = new InboxOutboxEngine({ nowEpochMs: () => nowMs, random: () => 0, reportTaskFailure: () => undefined });
    const recordStores = createInMemoryALReceiptRecordStores('server-ws-qbox:owner-answer', () => nowMs);
    const ownerControls: ALMessage[] = [];
    const aggregation = new WsQueueBoxServerReceiptAggregation({
        serverPeerId: 'server',
        receiptLosses: new WsQueueBoxServerReceiptLosses(),
        clock: { nowMs: () => nowMs },
        random: () => 0,
        newControlId: () => 'receipt-1',
        qosProvider: undefined,
        queueEngine: engine,
        recordStores,
        readIngressAdmission: async () => undefined,
        enqueueOutbox: async () => {
            throw new Error('no receipt is enqueued');
        },
        liveDelivery: { sendToResolvedPeer: () => 0, sendToResolvedPeerWithEvidence: () => ({ sentCount: 0, writes: [] }) },
        acceptServerControl: async (message) => {
            ownerControls.push(message);
            return ownerAnswer;
        },
        acceptServerReceipt: async () => ({ kind: 'not-handled' }),
        readOwnPendingReceipt: async (msgId) => msgId === 'delta-1' && ownPending === 'b-outside' ? ownPendingReceipt() : undefined,
        readOwnPendingAck: async () => undefined
    });
    onTestFinished(() => aggregation.dispose());
    return { aggregation, ownerControls, recordStores };
}

function ownPendingReceipt(): NonNullable<Awaited<ReturnType<WsQueueBoxServerReceiptAggregation.Dependencies['readOwnPendingReceipt']>>> {
    return {
        message: ownAck(),
        pending: {
            msgId: 'delta-1',
            mode: 'receiver',
            expectedPeerIds: ['b', 'c'],
            ackedPeerIds: [],
            outsideAudiencePeerIds: ['b'],
            refusedPeers: [],
            timeoutMs: 2_000,
            maxAttempts: 3,
            attempts: 1,
            deadlineAtMs: 31_000,
            firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
        }
    };
}

function readRecordKeys(recordStores: ALReceiptRecordStores): readonly string[] {
    const backend = recordStores.backend;
    return backend instanceof InMemoryAdmissionBackend ? backend.peekKeys() : [];
}

/** `b`'s own ACK of the server's publication `delta-1`. */
function ownAck(): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: 'ack-b', senderId: 'b', ts: 1_000, traceId: 'trace-delta-1' },
        toTestALAckPayload({
            ackedMsgId: 'delta-1',
            fromPeerId: 'b',
            toPeerId: 'server',
            originPeerId: 'server',
            logicalRecipientPeerId: 'b',
            carrier: 'ws',
            status: 'delivered',
            observedAtEpochMs: 1_000
        })
    );
}

/** `b` answering the server's publication `delta-1` that it is outside its audience. */
function outsideAudienceNack(): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: 'nack-b', senderId: 'b', ts: 1_000, traceId: 'trace-delta-1' },
        {
            msgId: 'delta-1',
            fromPeerId: 'b',
            toPeerId: 'server',
            logicalRecipientPeerId: 'b',
            originPeerId: 'server',
            reason: 'not-subscribed',
            observedAtEpochMs: 1_000,
            proof: null
        }
    );
}
