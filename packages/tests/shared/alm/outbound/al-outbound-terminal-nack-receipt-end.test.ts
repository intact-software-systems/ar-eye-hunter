import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundAckTrackingPlan, ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    enqueueOutboundOrThrow,
    type OutboundTestStores
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../../al-control-test-payloads.ts';

type ReceiptMode = ALOutboundAckTrackingPlan['mode'];

interface TerminalNackFixture {
    readonly runtime: ALOutboundMessageRuntime<OutboundTestPayload>;
    readonly stores: OutboundTestStores;
    readonly msg: ALMessage;
    readonly settlements: ALDeliverySettlement[];
    readonly sent: OutboundTestPayload[];
    readonly replannedFor: (readonly string[])[];
}

interface ExpectedReceiptEnd {
    readonly mode: ReceiptMode;
    readonly confirmedHopPeerIds: readonly string[];
    readonly confirmedPeerIds: readonly string[];
    readonly unconfirmedPeerIds: readonly string[];
}

const ACK_TIMEOUT_MS = 100;
const TRACE_ID = 'trace-terminal-nack-receipt-end';

describe('a terminal NACK from one of three expected recipients', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it.each(['receiver', 'hop'] as const)(
        'ends the receipt of every recipient when one of three answers a terminal NACK (%s)',
        async (mode) => {
            const fixture = await createTerminalNackFixture(mode);

            expect(await fixture.runtime.acceptControlMessage(expiredNack(fixture.msg, 'a'), 'peer')).toEqual({ kind: 'committed' });

            expect(await readReceipt(fixture)).toBeUndefined();
            expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(true);
            expect(readReceiptFacts(fixture)).toEqual(toExpectedEndFacts(fixture.msg, {
                mode,
                confirmedHopPeerIds: [],
                confirmedPeerIds: [],
                unconfirmedPeerIds: ['a', 'b', 'c']
            }));
        }
    );

    it('refuses the ACK of a recipient still owed once another recipient\'s terminal NACK ended the receipt', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        expect(await fixture.runtime.acceptControlMessage(expiredNack(fixture.msg, 'a'), 'peer')).toEqual({ kind: 'committed' });
        const settledBefore = fixture.settlements.length;

        expect(await fixture.runtime.acceptControlMessage(recipientAck(fixture.msg, 'b'), 'peer')).toEqual({
            kind: 'rejected',
            reason: 'AL acknowledgement confirms no peer of the pending outbound receipt'
        });

        expect(fixture.settlements.slice(settledBefore)).toEqual([]);
        expect(await readReceipt(fixture)).toBeUndefined();
    });

    it('retries the owed recipients at the ACK timeout when no recipient refused', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        expect(await fixture.runtime.acceptControlMessage(recipientAck(fixture.msg, 'b'), 'peer')).toEqual({ kind: 'committed' });

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 2);

        expect(fixture.replannedFor).toEqual([['a', 'c']]);
        expect(fixture.sent).toHaveLength(2);
    });

    it('retries nobody at the ACK timeout once one recipient\'s terminal NACK ended the receipt', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        expect(await fixture.runtime.acceptControlMessage(expiredNack(fixture.msg, 'a'), 'peer')).toEqual({ kind: 'committed' });

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 2);

        expect(fixture.replannedFor).toEqual([]);
        expect(fixture.sent).toHaveLength(1);
        expect(await readReceipt(fixture)).toBeUndefined();
        expect(readReceiptFacts(fixture).map((fact) => fact.kind)).toEqual(['acknowledgement', 'receipt-exhausted']);
    });

    it('ends the receipt of the recipient still owed when a second recipient answers a terminal NACK after a first confirmed', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        expect(await fixture.runtime.acceptControlMessage(recipientAck(fixture.msg, 'b'), 'peer')).toEqual({ kind: 'committed' });
        const settledBefore = fixture.settlements.length;

        expect(await fixture.runtime.acceptControlMessage(expiredNack(fixture.msg, 'a'), 'peer')).toEqual({ kind: 'committed' });

        expect(await readReceipt(fixture)).toBeUndefined();
        expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(true);
        expect(fixture.settlements.slice(settledBefore)).toEqual(toExpectedEndFacts(fixture.msg, {
            mode: 'receiver',
            confirmedHopPeerIds: ['b'],
            confirmedPeerIds: ['b'],
            unconfirmedPeerIds: ['a', 'c']
        }));
    });
});

async function createTerminalNackFixture(mode: ReceiptMode): Promise<TerminalNackFixture> {
    vi.useFakeTimers();
    const stores = createDefaultOutboundTestStores();
    const settlements: ALDeliverySettlement[] = [];
    const sent: OutboundTestPayload[] = [];
    const replannedFor: (readonly string[])[] = [];
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        settlements: (settlement) => settlements.push(settlement),
        sendPreparedMessage: async (prepared) => {
            sent.push(prepared);
            return { status: 'sent' as const, submissionAttempted: true };
        },
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
            ackTracking: {
                enabled: true,
                timeoutMs: ACK_TIMEOUT_MS,
                maxAttempts: 3,
                expectedPeerIds: ['a', 'b', 'c'],
                nextHopPeerIds: ['a', 'b', 'c'],
                mode
            },
            repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 3 }
        }),
        planRepairMessage: async (msg, request) => {
            replannedFor.push(request.failedPeerIds);
            return { msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }] };
        }
    });
    const msg = createOutboundMessage('terminal-nack-receipt-end', { traceId: TRACE_ID });
    await enqueueOutboundOrThrow(runtime, msg);
    expect(sent).toHaveLength(1);
    return { runtime, stores, msg, settlements, sent, replannedFor };
}

async function readReceipt(fixture: TerminalNackFixture) {
    return await fixture.stores.admissionStore.readPendingAck({ originPeerId: 'self', msgId: fixture.msg.id.msgId });
}

function readReceiptFacts(fixture: TerminalNackFixture): readonly ALDeliverySettlement[] {
    return fixture.settlements.filter(isReceiptFact);
}

function isReceiptFact(settlement: ALDeliverySettlement): boolean {
    return settlement.kind === 'acknowledgement' || settlement.kind === 'receipt-exhausted';
}

/** The two facts the owner states when `a`'s `expired` NACK ends the receipt: its acknowledgement, then the exhaustion. */
function toExpectedEndFacts(msg: ALMessage, receipt: ExpectedReceiptEnd): readonly ALDeliverySettlement[] {
    const common = { msgId: msg.id.msgId, traceId: TRACE_ID, carrier: 'ws', atMs: expect.any(Number), lane: 'durable' } as const;
    return [
        {
            ...common,
            kind: 'acknowledgement',
            mode: receipt.mode,
            confirmedHopPeerIds: receipt.confirmedHopPeerIds,
            unconfirmedHopPeerIds: ['a', 'b', 'c'].filter((peerId) => !receipt.confirmedHopPeerIds.includes(peerId)),
            expectedRecipientPeerIds: ['a', 'b', 'c'],
            confirmedRecipientPeerIds: receipt.confirmedPeerIds,
            unconfirmedRecipientPeerIds: receipt.unconfirmedPeerIds,
            outsideAudienceRecipientPeerIds: [],
            complete: false
        },
        {
            ...common,
            kind: 'receipt-exhausted',
            mode: receipt.mode,
            confirmedPeerIds: receipt.confirmedPeerIds,
            unconfirmedPeerIds: receipt.unconfirmedPeerIds,
            outsideAudiencePeerIds: [],
            cause: 'hop-refused',
            hopPeerId: 'a',
            nackReason: 'expired',
            detail: 'Hop a refused the message: expired.'
        }
    ];
}

/** The recipient's own refusal: the copy reached it past its deadline. */
function expiredNack(msg: ALMessage, recipientPeerId: string): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `nack-${recipientPeerId}`, ts: Date.now(), senderId: recipientPeerId, traceId: TRACE_ID },
        toTestALNackPayload({
            msgId: msg.id.msgId,
            fromPeerId: recipientPeerId,
            toPeerId: 'self',
            logicalRecipientPeerId: recipientPeerId,
            reason: 'expired',
            observedAtEpochMs: Date.now()
        })
    );
}

function recipientAck(msg: ALMessage, recipientPeerId: string): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: `ack-${recipientPeerId}`, ts: Date.now(), senderId: recipientPeerId, traceId: TRACE_ID },
        toTestALAckPayload({
            ackedMsgId: msg.id.msgId,
            fromPeerId: recipientPeerId,
            toPeerId: 'self',
            originPeerId: 'self',
            logicalRecipientPeerId: recipientPeerId,
            carrier: 'ws',
            status: 'delivered',
            observedAtEpochMs: Date.now()
        })
    );
}
