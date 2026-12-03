import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALNackControlMessage, newALRepairControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundPlanner } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOutboundAckTrackingPlan, ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createOutboundMessage,
    enqueueOutboundOrThrow,
    peekOutboundWorkReadyAt,
    type OutboundTestStores
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../../al-control-test-payloads.ts';

type ReceiptMode = ALOutboundAckTrackingPlan['mode'];

interface TerminalNackFixture {
    readonly runtime: ALOutboundMessageRuntime<OutboundTestPayload>;
    readonly stores: OutboundTestStores;
    readonly planOutgoingMessage: ALOutboundPlanner<OutboundTestPayload>;
    readonly msg: ALMessage;
    readonly settlements: ALDeliverySettlement[];
    readonly sent: OutboundTestPayload[];
    readonly replannedFor: (readonly string[])[];
}

interface ExpectedReceiptEnd {
    readonly mode: ReceiptMode;
    readonly confirmedPeerIds: readonly string[];
    readonly unconfirmedPeerIds: readonly string[];
    readonly refuserPeerId: string;
}

const ACK_TIMEOUT_MS = 100;
const TRACE_ID = 'trace-terminal-nack-receipt-end';
const FIXED_HOP = 'h';

describe('a terminal NACK from one of three expected recipients', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it.each(['receiver', 'hop'] as const)(
        'ends nothing when one of three refuses while the other two are owed (%s)',
        async (mode) => {
            const fixture = await createTerminalNackFixture(mode);

            expect(await fixture.runtime.acceptControlMessage(expiredNack(fixture.msg, 'a'), 'peer')).toEqual({ kind: 'committed' });

            const receipt = await readReceipt(fixture);
            expect(receipt).toMatchObject({ mode, expectedPeerIds: ['a', 'b', 'c'], ackedPeerIds: [], outsideAudiencePeerIds: [] });
            expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(false);
            expect(readReceiptFacts(fixture)).toEqual([]);
            expect(await peekOutboundWorkReadyAt(fixture.stores.workQueue, fixture.stores.admissionStore.namespace))
                .toBe(receipt?.deadlineAtMs);
        }
    );

    it.each(['receiver', 'hop'] as const)('counts another recipient\'s ACK after one refused (%s)', async (mode) => {
        const fixture = await createTerminalNackFixture(mode);
        await admitAll(fixture, [expiredNack(fixture.msg, 'a')]);

        expect(await fixture.runtime.acceptControlMessage(recipientAck(fixture.msg, 'b'), 'peer')).toEqual({ kind: 'committed' });

        expect((await readReceipt(fixture))?.ackedPeerIds).toEqual(['b']);
        expect(readReceiptFacts(fixture).map((fact) => fact.kind)).toEqual(['acknowledgement']);
    });

    it('retries the owed recipients at the ACK timeout when no recipient refused', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        await admitAll(fixture, [recipientAck(fixture.msg, 'b')]);

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 2);

        expect(fixture.replannedFor).toEqual([['a', 'c']]);
        expect(fixture.sent).toHaveLength(2);
    });

    it.each(['receiver', 'hop'] as const)(
        'retries the two owed recipients and not the one that refused at the ACK timeout (%s)',
        async (mode) => {
            const fixture = await createTerminalNackFixture(mode);
            await admitAll(fixture, [expiredNack(fixture.msg, 'a')]);

            await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 2);

            expect(fixture.replannedFor).toEqual([['b', 'c']]);
            expect(fixture.sent).toHaveLength(2);
            expect(readReceiptFacts(fixture)).toEqual([]);
        }
    );

    it.each(['receiver', 'hop'] as const)(
        'ends the receipt at the next ACK timeout when the others confirm after one refused (%s)',
        async (mode) => {
            const fixture = await createTerminalNackFixture(mode);
            await admitAll(fixture, [expiredNack(fixture.msg, 'a'), recipientAck(fixture.msg, 'b')]);
            const settledBefore = fixture.settlements.length;

            expect(await fixture.runtime.acceptControlMessage(recipientAck(fixture.msg, 'c'), 'peer')).toEqual({ kind: 'committed' });

            expect(fixture.settlements.slice(settledBefore).filter(isReceiptFact)).toEqual([
                expect.objectContaining({ kind: 'acknowledgement', confirmedRecipientPeerIds: ['b', 'c'], complete: false })
            ]);
            expect(await readReceipt(fixture)).toBeDefined();

            await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 2);

            // The timeout's end keeps the row as the final snapshot of who confirmed, as a spent budget's end does.
            expect((await readReceipt(fixture))?.ackedPeerIds).toEqual(['b', 'c']);
            expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(true);
            expect(fixture.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([
                toExpectedExhaustion(fixture.msg, { mode, confirmedPeerIds: ['b', 'c'], unconfirmedPeerIds: ['a'], refuserPeerId: 'a' })
            ]);
            expect(fixture.replannedFor).toEqual([]);
            expect(fixture.sent).toHaveLength(1);
        }
    );

    it.each(['receiver', 'hop'] as const)(
        'ends the receipt at the last refusal once every other recipient confirmed or refused (%s)',
        async (mode) => {
            const fixture = await createTerminalNackFixture(mode);
            await admitAll(fixture, [recipientAck(fixture.msg, 'b'), expiredNack(fixture.msg, 'a')]);
            expect(await readReceipt(fixture)).toBeDefined();
            const settledBefore = fixture.settlements.length;

            expect(await fixture.runtime.acceptControlMessage(expiredNack(fixture.msg, 'c'), 'peer')).toEqual({ kind: 'committed' });

            expect(await readReceipt(fixture)).toBeUndefined();
            expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(true);
            expect(fixture.settlements.slice(settledBefore).filter(isReceiptFact)).toEqual([
                toExpectedAcknowledgement(fixture.msg, mode, ['b'], ['a', 'c']),
                toExpectedExhaustion(fixture.msg, { mode, confirmedPeerIds: ['b'], unconfirmedPeerIds: ['a', 'c'], refuserPeerId: 'c' })
            ]);
        }
    );

    it.each([
        { name: 'its own', logicalRecipientPeerId: 'b' },
        { name: 'one naming the refused recipient', logicalRecipientPeerId: 'a' }
    ])(
        'ends the receipt on a confirmed recipient\'s terminal NACK ($name) and names the refusal that ends it',
        async ({ logicalRecipientPeerId }) => {
            const fixture = await createTerminalNackFixture('receiver');
            await admitAll(fixture, [expiredNack(fixture.msg, 'a'), recipientAck(fixture.msg, 'b'), recipientAck(fixture.msg, 'c')]);
            const settledBefore = fixture.settlements.length;

            expect(await fixture.runtime.acceptControlMessage(staleNack(fixture.msg, 'b', logicalRecipientPeerId), 'peer'))
                .toEqual({ kind: 'committed' });

            expect(await readReceipt(fixture)).toBeUndefined();
            expect(fixture.settlements.slice(settledBefore).filter(isReceiptFact)).toEqual([
                toExpectedAcknowledgement(fixture.msg, 'receiver', ['b', 'c'], ['a']),
                toExpectedExhaustion(fixture.msg, { mode: 'receiver', confirmedPeerIds: ['b', 'c'], unconfirmedPeerIds: ['a'], refuserPeerId: 'a' })
            ]);
        }
    );

    it('ends the receipt at the third refusal when all three refuse', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        await admitAll(fixture, [expiredNack(fixture.msg, 'a'), expiredNack(fixture.msg, 'b')]);
        expect(await readReceipt(fixture)).toBeDefined();
        expect(readReceiptFacts(fixture)).toEqual([]);

        expect(await fixture.runtime.acceptControlMessage(expiredNack(fixture.msg, 'c'), 'peer')).toEqual({ kind: 'committed' });

        expect(await readReceipt(fixture)).toBeUndefined();
        expect(readReceiptFacts(fixture)).toEqual([
            toExpectedAcknowledgement(fixture.msg, 'receiver', [], ['a', 'b', 'c']),
            toExpectedExhaustion(fixture.msg, { mode: 'receiver', confirmedPeerIds: [], unconfirmedPeerIds: ['a', 'b', 'c'], refuserPeerId: 'c' })
        ]);
    });

    it('completes the receipt when the recipient that refused confirms afterwards, as the other two do', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        await admitAll(fixture, [
            expiredNack(fixture.msg, 'a'),
            recipientAck(fixture.msg, 'a'),
            recipientAck(fixture.msg, 'b'),
            recipientAck(fixture.msg, 'c')
        ]);

        expect(readReceiptFacts(fixture).at(-1)).toEqual(expect.objectContaining({
            kind: 'acknowledgement',
            confirmedRecipientPeerIds: ['a', 'b', 'c'],
            complete: true
        }));
        expect(fixture.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([]);
    });

    it('ends nothing on a terminal NACK from a peer the receipt does not count while it owes others', async () => {
        const fixture = await createTerminalNackFixture('receiver', [FIXED_HOP]);

        expect(await fixture.runtime.acceptControlMessage(expiredNack(fixture.msg, FIXED_HOP), 'peer')).toEqual({ kind: 'committed' });

        expect((await readReceipt(fixture))?.expectedPeerIds).toEqual(['a', 'b', 'c']);
        expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(false);
        expect(readReceiptFacts(fixture)).toEqual([]);
    });

    it('keeps the repair-attempt row through a refusal that ends nothing', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        await admitAll(fixture, [retransmitRequest(fixture.msg, 'b')]);
        await vi.advanceTimersByTimeAsync(1);
        expect(await readRepairAttempt(fixture)).toBeDefined();

        await admitAll(fixture, [expiredNack(fixture.msg, 'a')]);

        expect(await readRepairAttempt(fixture)).toBeDefined();
    });
});

async function createTerminalNackFixture(mode: ReceiptMode, hopPeerIds?: readonly string[]): Promise<TerminalNackFixture> {
    vi.useFakeTimers();
    const stores = createDefaultOutboundTestStores();
    const settlements: ALDeliverySettlement[] = [];
    const sent: OutboundTestPayload[] = [];
    const replannedFor: (readonly string[])[] = [];
    const planOutgoingMessage: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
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
    });
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        hopPeerIds,
        settlements: (settlement) => settlements.push(settlement),
        sendPreparedMessage: async (prepared) => {
            sent.push(prepared);
            return { status: 'sent' as const, submissionAttempted: true };
        },
        planOutgoingMessage,
        planRepairMessage: async (msg, request) => {
            if (request.trigger === 'ack-timeout') {
                replannedFor.push(request.failedPeerIds);
            }
            return { msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }] };
        }
    });
    const msg = createOutboundMessage('terminal-nack-receipt-end', { traceId: TRACE_ID });
    await enqueueOutboundOrThrow(runtime, msg);
    expect(sent).toHaveLength(1);
    return { runtime, stores, planOutgoingMessage, msg, settlements, sent, replannedFor };
}

async function admitAll(fixture: TerminalNackFixture, controls: readonly ALMessage[]): Promise<void> {
    for (const control of controls) {
        expect(await fixture.runtime.acceptControlMessage(control, 'peer')).toEqual({ kind: 'committed' });
    }
}

async function readReceipt(fixture: TerminalNackFixture) {
    return await fixture.stores.admissionStore.readPendingAck({ originPeerId: 'self', msgId: fixture.msg.id.msgId });
}

async function readRepairAttempt(fixture: TerminalNackFixture) {
    const read = await fixture.stores.admissionStore.readOutgoingMessage({
        msg: fixture.msg,
        planner: fixture.planOutgoingMessage,
        observedCanonicalEntry: undefined,
        intent: 'enqueue',
        stampsAppliedSupersedence: true
    });
    return read.repairAttempt;
}

function readReceiptFacts(fixture: TerminalNackFixture): readonly ALDeliverySettlement[] {
    return fixture.settlements.filter(isReceiptFact);
}

function isReceiptFact(settlement: ALDeliverySettlement): boolean {
    return settlement.kind === 'acknowledgement' || settlement.kind === 'receipt-exhausted';
}

function toCommonFields(msg: ALMessage) {
    return { msgId: msg.id.msgId, traceId: TRACE_ID, carrier: 'ws', atMs: expect.any(Number), lane: 'durable' } as const;
}

/**
 * The open acknowledgement a refusal that ends the receipt states first. Every expected peer is a next hop here, and a
 * recipient's ACK completes its hop, so the hop lists are the recipient lists under either mode.
 */
function toExpectedAcknowledgement(
    msg: ALMessage,
    mode: ReceiptMode,
    confirmedPeerIds: readonly string[],
    unconfirmedPeerIds: readonly string[]
): ALDeliverySettlement {
    return {
        ...toCommonFields(msg),
        kind: 'acknowledgement',
        mode,
        confirmedHopPeerIds: confirmedPeerIds,
        unconfirmedHopPeerIds: unconfirmedPeerIds,
        expectedRecipientPeerIds: ['a', 'b', 'c'],
        confirmedRecipientPeerIds: confirmedPeerIds,
        unconfirmedRecipientPeerIds: unconfirmedPeerIds,
        outsideAudienceRecipientPeerIds: [],
        complete: false
    };
}

function toExpectedExhaustion(msg: ALMessage, receipt: ExpectedReceiptEnd): ALDeliverySettlement {
    return {
        ...toCommonFields(msg),
        kind: 'receipt-exhausted',
        mode: receipt.mode,
        confirmedPeerIds: receipt.confirmedPeerIds,
        unconfirmedPeerIds: receipt.unconfirmedPeerIds,
        outsideAudiencePeerIds: [],
        cause: 'hop-refused',
        hopPeerId: receipt.refuserPeerId,
        nackReason: 'expired',
        detail: `Hop ${receipt.refuserPeerId} refused the message: expired.`
    };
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

/** A `stale` terminal NACK from `fromPeerId` that speaks for `logicalRecipientPeerId`. */
function staleNack(msg: ALMessage, fromPeerId: string, logicalRecipientPeerId: string): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `stale-${fromPeerId}-${logicalRecipientPeerId}`, ts: Date.now(), senderId: fromPeerId, traceId: TRACE_ID },
        toTestALNackPayload({
            msgId: msg.id.msgId,
            fromPeerId,
            toPeerId: 'self',
            logicalRecipientPeerId,
            reason: 'stale',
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

/** The recipient's request for the message itself, which charges its repair attempt. */
function retransmitRequest(msg: ALMessage, recipientPeerId: string): ALMessage {
    return newALRepairControlMessage(
        { v: 4, msgId: `repair-${recipientPeerId}`, ts: Date.now(), senderId: recipientPeerId, traceId: TRACE_ID },
        { msgId: msg.id.msgId, fromPeerId: recipientPeerId, toPeerId: 'self', reason: 'retransmit', observedAtEpochMs: Date.now() }
    );
}
