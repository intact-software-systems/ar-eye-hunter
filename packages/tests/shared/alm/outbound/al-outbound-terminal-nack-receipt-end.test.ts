import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALNackControlMessage, newALRepairControlMessage } from '@shared/al-contracts/al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import { decodeALAdmissionControlValue } from '@shared/alm/al-admission-value-validation.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    toALOutboundControlHistoryKey,
    toALOutboundOriginMessageKey
} from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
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
    readonly refusals: readonly Readonly<{ peerId: string; reason: 'expired' | 'stale'; }>[];
}

interface ExpectedClasses {
    readonly confirmed: readonly string[];
    readonly refused: readonly string[];
    readonly unconfirmed: readonly string[];
}

const ACK_TIMEOUT_MS = 100;
/** The default time to live of `createOutboundMessage`: the message's deadline after its send. */
const MESSAGE_TTL_MS = 30_000;
const TRACE_ID = 'trace-terminal-nack-receipt-end';
const FIXED_HOP = 'h';

describe('a terminal NACK from one of three expected recipients', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it.each(['receiver', 'hop'] as const)(
        'records the refusal in the receipt row and ends nothing when one of three refuses while the other two are owed (%s)',
        async (mode) => {
            const fixture = await createTerminalNackFixture(mode);

            expect(await fixture.runtime.acceptControlMessage(expiredNack(fixture.msg, 'a'), 'peer')).toEqual({ kind: 'committed' });

            const receipt = await readReceipt(fixture);
            expect(receipt).toMatchObject({
                mode,
                expectedPeerIds: ['a', 'b', 'c'],
                ackedPeerIds: [],
                outsideAudiencePeerIds: [],
                refusedPeers: [{ peerId: 'a', reason: 'expired' }]
            });
            expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(false);
            expect(readReceiptFacts(fixture)).toEqual([
                toExpectedAcknowledgement(fixture.msg, mode, { confirmed: [], refused: ['a'], unconfirmed: ['b', 'c'] })
            ]);
            expect(await peekOutboundWorkReadyAt(fixture.stores.workQueue, fixture.stores.admissionStore.namespace))
                .toBe(receipt?.deadlineAtMs);
        }
    );

    it.each(['receiver', 'hop'] as const)('counts another recipient\'s ACK after one refused (%s)', async (mode) => {
        const fixture = await createTerminalNackFixture(mode);
        await admitAll(fixture, [expiredNack(fixture.msg, 'a')]);

        expect(await fixture.runtime.acceptControlMessage(recipientAck(fixture.msg, 'b'), 'peer')).toEqual({ kind: 'committed' });

        expect((await readReceipt(fixture))?.ackedPeerIds).toEqual(['b']);
        expect(readReceiptFacts(fixture).map((fact) => fact.kind)).toEqual(['acknowledgement', 'acknowledgement']);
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
            expect(readReceiptFacts(fixture).map((fact) => fact.kind)).toEqual(['acknowledgement']);
        }
    );

    it.each(['receiver', 'hop'] as const)(
        'ends the receipt at the last confirmation\'s commit when the others confirm after one refused (%s)',
        async (mode) => {
            const fixture = await createTerminalNackFixture(mode);
            await admitAll(fixture, [expiredNack(fixture.msg, 'a'), recipientAck(fixture.msg, 'b')]);
            const settledBefore = fixture.settlements.length;

            expect(await fixture.runtime.acceptControlMessage(recipientAck(fixture.msg, 'c'), 'peer')).toEqual({ kind: 'committed' });

            expect(fixture.settlements.slice(settledBefore).filter(isReceiptFact)).toEqual([
                toExpectedAcknowledgement(fixture.msg, mode, { confirmed: ['b', 'c'], refused: ['a'], unconfirmed: [] }),
                toExpectedExhaustion(fixture.msg, {
                    mode,
                    confirmedPeerIds: ['b', 'c'],
                    refusals: [{ peerId: 'a', reason: 'expired' }]
                })
            ]);
            // The end keeps the row as the final snapshot of who confirmed and who refused, as a timeout's end does.
            expect(await readReceipt(fixture)).toMatchObject({
                ackedPeerIds: ['b', 'c'],
                refusedPeers: [{ peerId: 'a', reason: 'expired' }]
            });
            expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(true);
            expect(await readRepairAttempt(fixture)).toBeUndefined();

            await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS * 4);

            expect(fixture.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toHaveLength(1);
            expect(fixture.replannedFor).toEqual([]);
            expect(fixture.sent).toHaveLength(1);
        }
    );

    it.each(['receiver', 'hop'] as const)(
        'names both refusals in the order admitted when two refuse and the third confirms last (%s)',
        async (mode) => {
            const fixture = await createTerminalNackFixture(mode);
            await admitAll(fixture, [staleNack(fixture.msg, 'c', 'c'), expiredNack(fixture.msg, 'a')]);
            expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(false);
            const settledBefore = fixture.settlements.length;

            await admitAll(fixture, [recipientAck(fixture.msg, 'b')]);

            expect(fixture.settlements.slice(settledBefore).filter(isReceiptFact)).toEqual([
                toExpectedAcknowledgement(fixture.msg, mode, { confirmed: ['b'], refused: ['c', 'a'], unconfirmed: [] }),
                toExpectedExhaustion(fixture.msg, {
                    mode,
                    confirmedPeerIds: ['b'],
                    refusals: [{ peerId: 'c', reason: 'stale' }, { peerId: 'a', reason: 'expired' }]
                })
            ]);
        }
    );

    it.each(['receiver', 'hop'] as const)(
        'ends the receipt at the last refusal once every other recipient confirmed or refused (%s)',
        async (mode) => {
            const fixture = await createTerminalNackFixture(mode);
            await admitAll(fixture, [recipientAck(fixture.msg, 'b'), expiredNack(fixture.msg, 'a')]);
            expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(false);
            const settledBefore = fixture.settlements.length;

            expect(await fixture.runtime.acceptControlMessage(expiredNack(fixture.msg, 'c'), 'peer')).toEqual({ kind: 'committed' });

            expect(await readReceipt(fixture)).toMatchObject({ refusedPeers: [{ peerId: 'a', reason: 'expired' }, { peerId: 'c', reason: 'expired' }] });
            expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(true);
            expect(fixture.settlements.slice(settledBefore).filter(isReceiptFact)).toEqual([
                toExpectedAcknowledgement(fixture.msg, mode, { confirmed: ['b'], refused: ['a', 'c'], unconfirmed: [] }),
                toExpectedExhaustion(fixture.msg, {
                    mode,
                    confirmedPeerIds: ['b'],
                    refusals: [{ peerId: 'a', reason: 'expired' }, { peerId: 'c', reason: 'expired' }]
                })
            ]);
        }
    );

    it('refuses a confirmed recipient\'s later terminal NACK, which names a message whose receipt already ended', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        await admitAll(fixture, [expiredNack(fixture.msg, 'a'), recipientAck(fixture.msg, 'b'), recipientAck(fixture.msg, 'c')]);
        const settledBefore = fixture.settlements.length;

        expect((await fixture.runtime.acceptControlMessage(staleNack(fixture.msg, 'b', 'b'), 'peer')).kind).not.toBe('committed');

        expect(fixture.settlements.slice(settledBefore).filter(isReceiptFact)).toEqual([]);
    });

    it('ends the receipt at the third refusal when all three refuse', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        await admitAll(fixture, [expiredNack(fixture.msg, 'a'), expiredNack(fixture.msg, 'b')]);
        expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(false);
        const settledBefore = fixture.settlements.length;

        expect(await fixture.runtime.acceptControlMessage(expiredNack(fixture.msg, 'c'), 'peer')).toEqual({ kind: 'committed' });

        expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(true);
        expect(fixture.settlements.slice(settledBefore).filter(isReceiptFact)).toEqual([
            toExpectedAcknowledgement(fixture.msg, 'receiver', { confirmed: [], refused: ['a', 'b', 'c'], unconfirmed: [] }),
            toExpectedExhaustion(fixture.msg, {
                mode: 'receiver',
                confirmedPeerIds: [],
                refusals: ['a', 'b', 'c'].map((peerId) => ({ peerId, reason: 'expired' }))
            })
        ]);
    });

    it('keeps a refusal past the NACK history\'s bound: later NACKs of the same message never forget it', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        await admitAll(fixture, [expiredNack(fixture.msg, 'a')]);
        await admitAll(fixture, Array.from({ length: 300 }, (_, index) => gapNack(fixture.msg, 'b', index)));
        expect(await readNackHistoryLength(fixture)).toBe(AL_MESSAGE_RESOURCE_LIMITS.collectionEntries);
        expect(await readReceipt(fixture)).toMatchObject({ refusedPeers: [{ peerId: 'a', reason: 'expired' }] });
        const settledBefore = fixture.settlements.length;

        await admitAll(fixture, [recipientAck(fixture.msg, 'b'), recipientAck(fixture.msg, 'c')]);

        expect(fixture.settlements.slice(settledBefore).filter((fact) => fact.kind === 'receipt-exhausted')).toEqual([
            toExpectedExhaustion(fixture.msg, { mode: 'receiver', confirmedPeerIds: ['b', 'c'], refusals: [{ peerId: 'a', reason: 'expired' }] })
        ]);
    });

    it('moves a refused recipient outside the audience on its later not-subscribed answer, and completes when the others confirm', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        await admitAll(fixture, [expiredNack(fixture.msg, 'a'), notSubscribedNack(fixture.msg, 'a')]);

        expect(await readReceipt(fixture)).toMatchObject({ outsideAudiencePeerIds: ['a'], refusedPeers: [] });

        await admitAll(fixture, [recipientAck(fixture.msg, 'b'), recipientAck(fixture.msg, 'c')]);

        expect(readReceiptFacts(fixture).at(-1)).toEqual(expect.objectContaining({
            kind: 'acknowledgement',
            confirmedRecipientPeerIds: ['b', 'c'],
            outsideAudienceRecipientPeerIds: ['a'],
            complete: true
        }));
        expect(fixture.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([]);
    });

    it('moves a refused recipient outside the audience on its later hop-end that confirms nobody, and completes when the others confirm', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        await admitAll(fixture, [expiredNack(fixture.msg, 'b'), notSubscribedHopEnd(fixture.msg, 'b')]);

        expect(await readReceipt(fixture)).toMatchObject({ outsideAudiencePeerIds: ['b'], refusedPeers: [] });

        await admitAll(fixture, [recipientAck(fixture.msg, 'a'), recipientAck(fixture.msg, 'c')]);

        expect(readReceiptFacts(fixture).at(-1)).toEqual(expect.objectContaining({
            kind: 'acknowledgement',
            confirmedRecipientPeerIds: ['a', 'c'],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: ['b'],
            complete: true
        }));
        expect(fixture.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([]);
    });

    it('takes the refusal out when the recipient that refused confirms afterwards, and completes as the other two confirm', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        await admitAll(fixture, [expiredNack(fixture.msg, 'a'), recipientAck(fixture.msg, 'a')]);

        expect(await readReceipt(fixture)).toMatchObject({ ackedPeerIds: ['a'], refusedPeers: [] });

        await admitAll(fixture, [recipientAck(fixture.msg, 'b'), recipientAck(fixture.msg, 'c')]);
        expect(readReceiptFacts(fixture).at(-1)).toEqual(expect.objectContaining({
            kind: 'acknowledgement',
            confirmedRecipientPeerIds: ['a', 'b', 'c'],
            complete: true
        }));
        expect(fixture.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([]);
    });

    it('ends at the ACK timeout, naming the refusal, a receipt a re-plan left owing nobody but the peer that refused', async () => {
        const fixture = await createTerminalNackFixture('hop', undefined, ['a', 'b']);
        await admitAll(fixture, [recipientAck(fixture.msg, 'a'), expiredNack(fixture.msg, 'b'), retransmitRequest(fixture.msg, 'b')]);
        await vi.advanceTimersByTimeAsync(1);
        expect(await readReceipt(fixture)).toMatchObject({
            expectedPeerIds: ['a', 'b'],
            ackedPeerIds: ['a'],
            refusedPeers: [{ peerId: 'b', reason: 'expired' }]
        });
        expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(false);
        expect(fixture.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([]);

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 2);

        expect(fixture.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([
            expect.objectContaining({
                mode: 'hop',
                confirmedPeerIds: ['a'],
                refusedPeerIds: ['b'],
                unconfirmedPeerIds: [],
                cause: 'hop-refused',
                refusals: [{ peerId: 'b', reason: 'expired' }]
            })
        ]);
        expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(true);
        expect(fixture.replannedFor).toEqual([]);
    });

    it('ends nothing on a terminal NACK from a peer the receipt does not count while it owes others', async () => {
        const fixture = await createTerminalNackFixture('receiver', [FIXED_HOP]);

        expect(await fixture.runtime.acceptControlMessage(expiredNack(fixture.msg, FIXED_HOP), 'peer')).toEqual({ kind: 'committed' });

        expect((await readReceipt(fixture))?.expectedPeerIds).toEqual(['a', 'b', 'c']);
        expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(false);
        expect(readReceiptFacts(fixture)).toEqual([]);
    });

    it('keeps the repair-attempt row and the ACK timer through a refusal that ends nothing', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        await admitAll(fixture, [retransmitRequest(fixture.msg, 'b')]);
        await vi.advanceTimersByTimeAsync(1);
        const repairAttempt = await readRepairAttempt(fixture);
        expect(repairAttempt).toBeDefined();
        const deadlineAtMs = (await readReceipt(fixture))?.deadlineAtMs;

        await admitAll(fixture, [expiredNack(fixture.msg, 'a')]);

        expect(await readRepairAttempt(fixture)).toEqual(repairAttempt);
        expect((await readReceipt(fixture))?.deadlineAtMs).toBe(deadlineAtMs);
        expect(await peekOutboundWorkReadyAt(fixture.stores.workQueue, fixture.stores.admissionStore.namespace)).toBe(deadlineAtMs);
    });
});

// No migration and no reader of the old shape: a row an earlier build wrote is a corrupt record to every reader.
describe('a receipt row written before the refused list existed', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('is a corrupt record: a control for its message throws, its ACK timer ends for good, and the sender is told nothing more', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        const corruptRecords = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const { refusedPeers: _omitted, ...earlierRow } = (await readReceipt(fixture))!;
        await writeReceiptRow(fixture, earlierRow);

        await expect(fixture.stores.admissionStore.readPendingAck(toReceiptRef(fixture))).rejects.toThrow(ALAdmissionCorruptionError);
        await expect(fixture.runtime.acceptControlMessage(recipientAck(fixture.msg, 'b'), 'peer')).rejects.toThrow(ALAdmissionCorruptionError);

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS * 10);

        expect(corruptRecords).toHaveBeenCalledWith(
            'ALM work ended on a corrupt record',
            expect.stringContaining('ack-timeout'),
            expect.any(ALAdmissionCorruptionError)
        );
        expect(fixture.replannedFor).toEqual([]);
        expect(fixture.sent).toHaveLength(1);
        expect(readReceiptFacts(fixture)).toEqual([]);
        expect(fixture.settlements.filter((settlement) => settlement.kind === 'expired')).toEqual([]);
        expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(false);
    });

    it('states no end at the message deadline, and every read of the row throws until an expiry sweep removes it', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const { refusedPeers: _omitted, ...earlierRow } = (await readReceipt(fixture))!;
        await writeReceiptRow(fixture, earlierRow);

        await vi.advanceTimersByTimeAsync(MESSAGE_TTL_MS + 1_000);

        expect(fixture.settlements.map((settlement) => settlement.kind)).toEqual(['attempt-started', 'attempt-settled']);
        expect(await fixture.stores.admissionStore.readSentMessage(fixture.msg.id.msgId)).toBeUndefined();
        // Every backend decodes a row before it checks its expiry, so the expired row still throws on read.
        await expect(fixture.stores.admissionStore.readPendingAck(toReceiptRef(fixture))).rejects.toThrow(ALAdmissionCorruptionError);

        fixture.stores.backend.evictExpired();

        expect(await fixture.stores.admissionStore.readPendingAck(toReceiptRef(fixture))).toBeUndefined();
    });

    it('makes the message\'s hand-over to another carrier throw: ending it reads the row, and the page\'s disposal reports it', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        const { refusedPeers: _omitted, ...earlierRow } = (await readReceipt(fixture))!;
        await writeReceiptRow(fixture, earlierRow);
        const dispose = takeOverDisposal(fixture);

        await expect(fixture.stores.admissionStore.readMessageEnd({ msgId: fixture.msg.id.msgId, handsOver: false, readsHandOverFloor: false })).rejects
            .toThrow(
                ALAdmissionCorruptionError
            );
        await expect(fixture.runtime.handOver(fixture.msg.id.msgId)).rejects.toThrow(ALAdmissionCorruptionError);

        expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(false);
        await expect(dispose()).rejects.toThrow(ALAdmissionCorruptionError);
    });

    it('states `cancelled` on a cancel, but stores no end: ending it reads the row, and the page\'s disposal reports it', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        const { refusedPeers: _omitted, ...earlierRow } = (await readReceipt(fixture))!;
        await writeReceiptRow(fixture, earlierRow);
        const dispose = takeOverDisposal(fixture);

        expect(fixture.runtime.cancel(fixture.msg.id.msgId, TRACE_ID)).toBe('cancelled');
        await vi.advanceTimersByTimeAsync(1);

        expect(fixture.settlements.filter((settlement) => settlement.kind === 'cancelled')).toHaveLength(1);
        expect((await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))?.ended).toBe(false);
        await expect(dispose()).rejects.toThrow(ALAdmissionCorruptionError);
    });

    it('touches no other message of the sender: its next send is admitted, sent and receipted as before', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        const { refusedPeers: _omitted, ...earlierRow } = (await readReceipt(fixture))!;
        await writeReceiptRow(fixture, earlierRow);
        const next = createOutboundMessage('after-corrupt-receipt', { traceId: TRACE_ID });

        await enqueueOutboundOrThrow(fixture.runtime, next);

        expect(fixture.sent).toHaveLength(2);
        expect(await fixture.stores.admissionStore.readPendingAck({ originPeerId: 'self', msgId: next.id.msgId }))
            .toMatchObject({ expectedPeerIds: ['a', 'b', 'c'], refusedPeers: [] });
    });
});

/** A row a build that holds one more field than this one wrote: this build reads it as corrupt too. */
describe('a receipt row written by a build with a field this one does not know', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('is a corrupt record: the decoder refuses every field it does not know', async () => {
        const fixture = await createTerminalNackFixture('receiver');
        await writeReceiptRow(fixture, { ...(await readReceipt(fixture))!, laterField: [] });

        await expect(fixture.stores.admissionStore.readPendingAck(toReceiptRef(fixture))).rejects.toThrow(ALAdmissionCorruptionError);
    });
});

/** The runtime's own disposal, for the test to await; the fixture's teardown finds it already done. */
function takeOverDisposal(fixture: TerminalNackFixture): () => Promise<void> {
    const dispose = fixture.runtime.dispose.bind(fixture.runtime);
    vi.spyOn(fixture.runtime, 'dispose').mockResolvedValue(undefined);
    return dispose;
}

function toReceiptRef(fixture: TerminalNackFixture) {
    return { originPeerId: 'self', msgId: fixture.msg.id.msgId };
}

/** Writes the message's receipt row as another build would, retained to the message's deadline as the runtime does. */
async function writeReceiptRow(fixture: TerminalNackFixture, row: object): Promise<void> {
    const expiresAtMs = (await fixture.stores.admissionStore.readStoredMessage(fixture.msg.id.msgId))!.reference.expiresAtMs;
    await fixture.stores.backend.write(async (transaction) => {
        await transaction.set(
            toALOutboundOriginMessageKey({ row: 'pending-ack', namespace: fixture.stores.admissionStore.namespace, ...toReceiptRef(fixture) }),
            row,
            expiresAtMs
        );
    });
}

/**
 * The message is the second of its ordered track, so a recipient's gap report names the first as missing.
 * `replanExpectedPeerIds`, when given, is the expected set a peer's repair request re-plans the receipt to: its plan
 * replaces the expected set with them, as a targeted RTC repair does under `hop`.
 */
async function createTerminalNackFixture(
    mode: ReceiptMode,
    hopPeerIds?: readonly string[],
    replanExpectedPeerIds?: readonly string[]
): Promise<TerminalNackFixture> {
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
            const replaced = request.trigger !== 'ack-timeout' && replanExpectedPeerIds !== undefined;
            return {
                msg,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
                ...(replaced
                    ? {
                        ackTracking: {
                            enabled: true,
                            timeoutMs: ACK_TIMEOUT_MS,
                            maxAttempts: 3,
                            expectedPeerIds: replanExpectedPeerIds,
                            expectedPeerIdsUpdate: 'replace' as const,
                            nextHopPeerIds: replanExpectedPeerIds,
                            mode
                        }
                    }
                    : {})
            };
        }
    });
    const msg = { ...createOutboundMessage('terminal-nack-receipt-end', { traceId: TRACE_ID }), ordering: { orderingKey: 'terminal-track', epoch: 0, seq: 2 } };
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

/** The NACK history of the message, bounded: the refusal that opened it has left it. */
async function readNackHistoryLength(fixture: TerminalNackFixture): Promise<number> {
    const msgId = fixture.msg.id.msgId;
    const history = await fixture.stores.backend.read(
        toALOutboundControlHistoryKey(fixture.stores.admissionStore.namespace, 'nacks', msgId),
        (value) => decodeALAdmissionControlValue(value, msgId, 'nacks')
    );
    return history?.values.length ?? 0;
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
 * The open acknowledgement a refusal states. Every expected peer is a next hop here, and a recipient's ACK completes
 * its hop, so under `receiver` the open hops are those neither confirmed nor completed, a refused one included, and
 * under `hop` the hop lists are the classes.
 */
function toExpectedAcknowledgement(msg: ALMessage, mode: ReceiptMode, classes: ExpectedClasses): ALDeliverySettlement {
    return {
        ...toCommonFields(msg),
        kind: 'acknowledgement',
        mode,
        confirmedHopPeerIds: classes.confirmed,
        unconfirmedHopPeerIds: mode === 'hop'
            ? classes.unconfirmed
            : ['a', 'b', 'c'].filter((peerId) => !classes.confirmed.includes(peerId)),
        expectedRecipientPeerIds: ['a', 'b', 'c'],
        confirmedRecipientPeerIds: classes.confirmed,
        unconfirmedRecipientPeerIds: classes.unconfirmed,
        refusedRecipientPeerIds: classes.refused,
        outsideAudienceRecipientPeerIds: [],
        complete: false
    };
}

/** A receipt that owes nobody and that the refusals ended, each named in the order admitted. */
function toExpectedExhaustion(msg: ALMessage, receipt: ExpectedReceiptEnd): ALDeliverySettlement {
    return {
        ...toCommonFields(msg),
        kind: 'receipt-exhausted',
        mode: receipt.mode,
        confirmedPeerIds: receipt.confirmedPeerIds,
        refusedPeerIds: receipt.refusals.map((refusal) => refusal.peerId),
        unconfirmedPeerIds: [],
        outsideAudiencePeerIds: [],
        cause: 'hop-refused',
        refusals: receipt.refusals,
        detail: toExpectedDetail(receipt.refusals)
    };
}

function toExpectedDetail(refusals: ExpectedReceiptEnd['refusals']): string {
    if (refusals.length === 1) {
        return `Hop ${refusals[0]!.peerId} refused the message: ${refusals[0]!.reason}.`;
    }
    return refusals.length === 2
        ? `Hops ${refusals[0]!.peerId} and ${refusals[1]!.peerId} refused the message: ${refusals[0]!.peerId} ${refusals[0]!.reason}, ${refusals[1]!.peerId} ${
            refusals[1]!.reason
        }.`
        : 'Hops a, b and c refused the message: a expired, b expired, c expired.';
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

/** A gap report from `recipientPeerId` naming the track's first message, one per number, each a new entry of the message's NACK history. */
function gapNack(msg: ALMessage, recipientPeerId: string, index: number): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `gap-${recipientPeerId}-${index}`, ts: Date.now(), senderId: recipientPeerId, traceId: TRACE_ID },
        toTestALNackPayload({
            msgId: msg.id.msgId,
            fromPeerId: recipientPeerId,
            toPeerId: 'self',
            logicalRecipientPeerId: recipientPeerId,
            reason: 'gap',
            orderingKey: toALOrderingTrackKey(msg),
            expectedSeq: 1,
            missingRanges: [{ from: 1, to: 1 }],
            gapRequestNumber: index + 1,
            observedAtEpochMs: Date.now() + index
        })
    );
}

/** The recipient's own answer that it is outside the audience. */
function notSubscribedNack(msg: ALMessage, recipientPeerId: string): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `not-subscribed-${recipientPeerId}`, ts: Date.now(), senderId: recipientPeerId, traceId: TRACE_ID },
        toTestALNackPayload({
            msgId: msg.id.msgId,
            fromPeerId: recipientPeerId,
            toPeerId: 'self',
            logicalRecipientPeerId: recipientPeerId,
            reason: 'not-subscribed',
            observedAtEpochMs: Date.now()
        })
    );
}

/** The recipient's own hop-end that delivered nothing, which stands for its `not-subscribed` NACK. */
function notSubscribedHopEnd(msg: ALMessage, recipientPeerId: string): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: `hop-end-${recipientPeerId}`, ts: Date.now(), senderId: recipientPeerId, traceId: TRACE_ID },
        toTestALAckPayload({
            ackedMsgId: msg.id.msgId,
            fromPeerId: recipientPeerId,
            toPeerId: 'self',
            originPeerId: 'self',
            logicalRecipientPeerId: recipientPeerId,
            carrier: 'ws',
            status: 'subtree-complete-not-subscribed',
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
