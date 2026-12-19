import { Temporal } from '@js-temporal/polyfill';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTestALOutboundWorkPort } from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type {
    ALOutboundCommitBundle,
    ALOutboundPlanner
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { toALOutboundCanonicalKey } from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import { ALOutboundDispatchAdmission } from '@shared/alm/outbound/al-outbound-dispatch-admission.ts';
import type {
    ALOutboundDropReasonCode,
    ALOutboundSettlementFact
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { ALOutboundRepairAdmission } from '@shared/alm/outbound/al-outbound-repair-admission.ts';
import { ALOutboundRepairRetransmission } from '@shared/alm/outbound/al-outbound-repair-retransmission.ts';
import { toALOutboundReadCommitFences } from '@shared/alm/outbound/message-end/to-al-outbound-message-end-bundle.ts';
import { EntityStatus, InMemoryQueueBox } from '@shared/mod.ts';
import { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { CircuitBreakerPolicy } from '@shared/resilience/circuit-breaker.ts';
import { RetryableConflictError } from '@shared/resilience/try-with-policy.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createFirstServerReceipt,
    createOutboundMessage,
    readOutboundTestAdmission,
    type OutboundTestStores
} from '../outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../outbound-test-payload.ts';

/**
 * The re-plan refusals compared: a revoked publisher ends its handle, and a dequeue also ends an `unsupported` re-plan;
 * every other refusal keeps its silent drop.
 */
type ReplanRefusal = Extract<ALOutboundDropReasonCode, 'no-publish-grant' | 'unsupported' | 'unauthorized'>;

const DEQUEUE_TYPE = 'WS_OUTBOX';

const REFUSAL_CASES: readonly [ReplanRefusal, boolean][] = [
    ['no-publish-grant', true],
    ['unsupported', false],
    ['unauthorized', false]
];

const DEQUEUE_REFUSAL_CASES: readonly [ReplanRefusal, boolean][] = [
    ['no-publish-grant', true],
    ['unsupported', true],
    ['unauthorized', false]
];

describe('a re-plan of a stored own message its sender may no longer publish', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it.each(REFUSAL_CASES)(
        'a retransmit refused %s ends the message and states that refusal once, so its ack-timeout restates nothing: %s',
        async (code, stated) => {
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(1_000);
            const stores = createDefaultOutboundTestStores();
            const message = createOutboundMessage(`retransmit-${code}`);
            await admitDurably(stores, message, true);
            const facts: ALOutboundSettlementFact[] = [];

            await createRetransmission(stores, facts, toRefusingPlanner(code)).retransmitByMsgId(message.id.msgId, {
                attemptIdentity: `nack-retry-${code}`
            });
            const receiptAfterRetransmit = await readReceipt(stores, message);
            const endedAfterRetransmit = (await stores.admissionStore.readStoredMessage(message.id.msgId))?.ended;
            await createRepairAdmission(stores, facts, toRefusingPlanner(code)).retryPendingAck(message.id.msgId);

            expect(facts).toEqual(stated ? [toRefusedFact(message, code)] : []);
            expect(endedAfterRetransmit).toBe(stated);
            expect(receiptAfterRetransmit).toBeDefined();
        }
    );

    it('reports a hint\'s refused re-plan by its drop reason, never as a missing message', async () => {
        const warnings: string[] = [];
        vi.spyOn(console, 'warn').mockImplementation((warning: string) => {
            warnings.push(warning);
        });
        const stores = createDefaultOutboundTestStores();
        const message = createOutboundMessage('hint-no-publish-grant');
        await admitDurably(stores, message);

        await createRetransmission(stores, [], toRefusingPlanner('no-publish-grant')).retransmitFromRepairHint({
            msgId: message.id.msgId,
            request: { trigger: 'repair', failedPeerIds: [], missingRanges: [] },
            effectId: 'hint-1',
            attemptIdentity: 'hint-1',
            claims: 1
        });

        expect(warnings).toEqual(['Skipping outbound repair of a refused re-plan: Refused no-publish-grant on re-plan']);
    });

    it.each(REFUSAL_CASES)('an ack-timeout retry refused %s ends the message and states that refusal: %s', async (code, stated) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const stores = createDefaultOutboundTestStores();
        const message = createOutboundMessage(`ack-timeout-${code}`);
        await admitDurably(stores, message, true);
        const facts: ALOutboundSettlementFact[] = [];

        await createRepairAdmission(stores, facts, toRefusingPlanner(code)).retryPendingAck(message.id.msgId);

        expect(facts).toEqual(stated ? [toRefusedFact(message, code)] : []);
        expect((await stores.admissionStore.readStoredMessage(message.id.msgId))?.ended).toBe(stated);
        expect(await readReceipt(stores, message)).toBeDefined();
    });

    it('states no refusal over a receipt a same-sender commit completed after the retry read it: the conflict retries afresh', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const stores = createDefaultOutboundTestStores();
        const message = createOutboundMessage('ack-timeout-completed');
        await admitDurably(stores, message, true);
        const facts: ALOutboundSettlementFact[] = [];
        completeReceiptAfterNextRead(stores, message);
        const repair = createRepairAdmission(stores, facts, toRefusingPlanner('no-publish-grant'));

        await expect(repair.retryPendingAck(message.id.msgId)).rejects.toBeInstanceOf(RetryableConflictError);
        await repair.retryPendingAck(message.id.msgId);

        expect(facts).toEqual([]);
    });

    it('states a dequeue\'s refusal once in its own commit, a conflicting commit leaving the retried dequeue to state it', async () => {
        const outbox = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(Date.now()));
        const settlements: ALDeliverySettlement[] = [];
        const message = createOutboundMessage('dequeue-conflict');
        const stores = createDefaultOutboundTestStores(outbox);
        // The first commit of the refused dequeue conflicts, as a same-sender commit since its decision read makes it.
        vi.spyOn(stores.admissionStore, 'commitBundle').mockResolvedValueOnce('conflict');
        const runtime = createDefaultOutboundTestRuntime({
            outbox,
            stores,
            dequeue: { types: new Set([DEQUEUE_TYPE]), resilience: createDequeueResilience() },
            settlements: (settlement) => settlements.push(settlement),
            planOutgoingMessage: toRefusingPlanner('no-publish-grant'),
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
        });
        const queued = QueueBoxUtilities.toResourceEntryFromMsg(message, DEQUEUE_TYPE, Temporal.Now.instant());
        await outbox.enqueueIfAbsent(queued);

        await runtime.ready();
        await vi.waitFor(async () => expect((await outbox.getItem(queued.key))?.status).toBe(EntityStatus.COMPLETED));

        expect(settlements.filter((settlement) => settlement.kind === 'admission')).toEqual([
            expect.objectContaining(toRefusedFact(message, 'no-publish-grant'))
        ]);
    });

    it.each(DEQUEUE_REFUSAL_CASES)('a dequeue refused %s completes its row and states that refusal: %s', async (code, stated) => {
        const outbox = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(Date.now()));
        const settlements: ALDeliverySettlement[] = [];
        const message = createOutboundMessage(`dequeue-${code}`);
        const runtime = createDefaultOutboundTestRuntime({
            outbox,
            dequeue: { types: new Set([DEQUEUE_TYPE]), resilience: createDequeueResilience() },
            settlements: (settlement) => settlements.push(settlement),
            planOutgoingMessage: toRefusingPlanner(code),
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
        });
        const queued = QueueBoxUtilities.toResourceEntryFromMsg(message, DEQUEUE_TYPE, Temporal.Now.instant());
        await outbox.enqueueIfAbsent(queued);

        await runtime.ready();

        expect((await outbox.getItem(queued.key))?.status).toBe(EntityStatus.COMPLETED);
        expect(settlements.filter((settlement) => settlement.kind === 'admission')).toEqual(
            stated ? [expect.objectContaining(toRefusedFact(message, code))] : []
        );
    });

    it('a held send whose first dequeue sent it with a receipt, re-claimed after its completion was lost, keeps an unsupported re-plan silent and its receipt running', async () => {
        const outcome = await runResentHeldSend({ name: 'held-tracked-then-unsupported', ackTracking: RECEIVER_TRACKING, serverReceipt: false });

        expect(outcome.sent).toEqual([outcome.message.id.msgId]);
        expect(outcome.admissionSettlements).toEqual([]);
        expect(outcome.ended).toBe(false);
        expect(outcome.receipt).toBeDefined();
    });

    it('a held send with no receipt, re-claimed after its sending dequeue lost its completion, still ends rejected on an unsupported re-plan', async () => {
        // The stated residual, not the wanted answer: plans/backlog.md, "The dequeue settle's residual risk (S8-ii, D597)".
        const outcome = await runResentHeldSend({ name: 'held-untracked-then-unsupported', ackTracking: undefined, serverReceipt: false });

        expect(outcome.sent).toEqual([outcome.message.id.msgId]);
        expect(outcome.admissionSettlements).toEqual([
            expect.objectContaining(toRefusedFact(outcome.message, 'unsupported'))
        ]);
        expect(outcome.ended).toBe(true);
    });

    it('a held send whose receipt row the server\'s first receipt opened, re-claimed after its completion was lost, keeps an unsupported re-plan silent and its receipt running', async () => {
        const outcome = await runResentHeldSend({
            name: 'held-server-receipt-then-unsupported',
            ackTracking: SERVER_OPENED_TRACKING,
            serverReceipt: true
        });

        expect(outcome.sent).toEqual([outcome.message.id.msgId]);
        expect(outcome.receiptsAtLoss).toEqual([undefined, expect.objectContaining({ msgId: outcome.message.id.msgId })]);
        expect(outcome.admissionSettlements).toEqual([]);
        expect(outcome.ended).toBe(false);
        expect(outcome.receipt).toBeDefined();
    });

    it('a held receiver send the server has not yet receipted, re-claimed after its completion was lost, still ends rejected on an unsupported re-plan', async () => {
        // The stated residual, as for an untracked send: no row marks the earlier dispatch until the server's first receipt.
        const outcome = await runResentHeldSend({
            name: 'held-unreceipted-then-unsupported',
            ackTracking: SERVER_OPENED_TRACKING,
            serverReceipt: false
        });

        expect(outcome.sent).toEqual([outcome.message.id.msgId]);
        expect(outcome.receiptsAtLoss).toEqual([undefined]);
        expect(outcome.admissionSettlements).toEqual([
            expect.objectContaining(toRefusedFact(outcome.message, 'unsupported'))
        ]);
        expect(outcome.ended).toBe(true);
    });
});

const RECEIVER_TRACKING = {
    enabled: true,
    timeoutMs: 20_000,
    maxAttempts: 3,
    expectedPeerIds: ['peer-1'],
    nextHopPeerIds: ['peer-1'],
    mode: 'receiver' as const
};

/**
 * A WS client's `receiver` receipt before the server's first receipt: it expects nobody and names no next hop yet, so
 * its dispatch opens no row, and only the WS server's receipt opens it.
 */
const SERVER_OPENED_TRACKING: typeof RECEIVER_TRACKING = { ...RECEIVER_TRACKING, expectedPeerIds: [], nextHopPeerIds: [] };

interface ResentHeldSendInput {
    readonly name: string;
    readonly ackTracking: typeof RECEIVER_TRACKING | undefined;
    /** Whether the server's first receipt for the send is admitted between its dispatch commit and the re-claim. */
    readonly serverReceipt: boolean;
}

interface ResentHeldSendOutcome {
    readonly message: ReturnType<typeof createOutboundMessage>;
    readonly sent: readonly string[];
    readonly admissionSettlements: readonly ALDeliverySettlement[];
    readonly ended: boolean | undefined;
    readonly receipt: Awaited<ReturnType<typeof readReceipt>>;
    /** The receipt row when the completion was lost, and again after the server's receipt when one is admitted. */
    readonly receiptsAtLoss: readonly Awaited<ReturnType<typeof readReceipt>>[];
}

/**
 * A held send's first dequeue sends it and commits, its claimed row's completion is lost, and the row's re-claim
 * re-plans the message, now refused `unsupported`.
 */
async function runResentHeldSend(input: ResentHeldSendInput): Promise<ResentHeldSendOutcome> {
    const outbox = new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(Date.now()));
    const settlements: ALDeliverySettlement[] = [];
    const sent: string[] = [];
    const message = createOutboundMessage(input.name);
    const stores = createDefaultOutboundTestStores(outbox);
    const receiptsAtLoss: Awaited<ReturnType<typeof readReceipt>>[] = [];
    const afterLoss = async (): Promise<void> => {
        receiptsAtLoss.push(await readReceipt(stores, message));
        if (input.serverReceipt) {
            await admitServerReceipt(outbox, stores, message);
            receiptsAtLoss.push(await readReceipt(stores, message));
        }
    };
    const runtime = createDefaultOutboundTestRuntime({
        outbox,
        stores,
        dequeue: { types: new Set(['outbox']), resilience: createDequeueResilience() },
        settlements: (settlement) => settlements.push(settlement),
        planOutgoingMessage: createHeldThenResentPlanner(stores, input.ackTracking, afterLoss),
        sendPreparedMessage: async (_prepared, _phase, lifecycle) => {
            sent.push(lifecycle.canonicalMessage.id.msgId);
            return { status: 'sent', submissionAttempted: true };
        }
    });

    await runtime.enqueueIfAbsent(message);
    await runtime.ready();
    await vi.waitFor(async () => expect(await readOutboxRowStatus(stores, message)).toBe(EntityStatus.COMPLETED));

    return {
        message,
        sent,
        admissionSettlements: settlements.filter((settlement) => settlement.kind === 'admission'),
        ended: (await stores.admissionStore.readStoredMessage(message.id.msgId))?.ended,
        receipt: await readReceipt(stores, message),
        receiptsAtLoss
    };
}

/** Admits the WS server's first receipt for `message` through a second runtime over the same stores that claims no queue type. */
async function admitServerReceipt(
    outbox: InMemoryQueueBox,
    stores: OutboundTestStores,
    message: ReturnType<typeof createOutboundMessage>
): Promise<void> {
    const receiver = createDefaultOutboundTestRuntime({
        outbox,
        stores,
        planOutgoingMessage: toRefusingPlanner('unsupported'),
        sendPreparedMessage: async () => {
            throw new Error('The receipt runtime sends nothing');
        }
    });
    await receiver.acceptServerControl(createFirstServerReceipt({ message, phase: 'admitted', expectedRecipientPeerIds: ['peer-1'] }));
}

/**
 * Holds the send at its admission and sends it at its first dequeue. Arranges on `stores` the loss of that dequeue's
 * completion, after which `afterLoss` runs and every dequeue refuses the send `unsupported`.
 */
function createHeldThenResentPlanner(
    stores: OutboundTestStores,
    ackTracking: typeof RECEIVER_TRACKING | undefined,
    afterLoss: () => Promise<void>
): ALOutboundPlanner<OutboundTestPayload> {
    let dequeuePlanner: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
        msg,
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: [{ peer: 'receiver' }],
        ackTracking
    });
    loseFirstDequeueCompletion(stores, async () => {
        dequeuePlanner = toRefusingPlanner('unsupported');
        await afterLoss();
    });
    return (msg, authority) =>
        authority === undefined
            ? { msg, dropReasonCode: undefined, lane: 'durable', preparedMessages: [], ackTracking }
            : dequeuePlanner(msg, authority);
}

/**
 * The first dequeue commit lands and its runner is lost before it completes the claimed row, so the row is claimed
 * again; `afterLoss` runs between the two.
 */
function loseFirstDequeueCompletion(stores: OutboundTestStores, afterLoss: () => Promise<void>): void {
    const store = stores.admissionStore;
    const commitBundle = store.commitBundle.bind(store);
    const commitBundles = store.commitBundles.bind(store);
    let lost = false;
    const loseOnce = async (
        bundles: readonly ALOutboundCommitBundle<OutboundTestPayload>[],
        result: 'committed' | 'conflict' | 'expired'
    ): Promise<typeof result> => {
        if (!lost && result === 'committed' && bundles.some((bundle) => bundle.claimedCanonical !== undefined)) {
            lost = true;
            await afterLoss();
            throw new Error('Lost between the dispatch commit and the claimed row\'s completion');
        }
        return result;
    };
    vi.spyOn(store, 'commitBundle').mockImplementation(async (bundle, observation) => await loseOnce([bundle], await commitBundle(bundle, observation)));
    vi.spyOn(store, 'commitBundles').mockImplementation(async (bundles) => await loseOnce(bundles, await commitBundles(bundles)));
}

async function readOutboxRowStatus(
    stores: OutboundTestStores,
    message: ReturnType<typeof createOutboundMessage>
): Promise<EntityStatus | undefined> {
    return (await stores.workQueue.getItem(toALOutboundCanonicalKey(stores.admissionStore.canonicalScope, message)))?.status;
}

/** A same-sender commit, as a completing ACK writes, lands between the retry's read and its own commit. */
function completeReceiptAfterNextRead(stores: OutboundTestStores, message: ReturnType<typeof createOutboundMessage>): void {
    const readRepairMessage = stores.admissionStore.readRepairMessage.bind(stores.admissionStore);
    vi.spyOn(stores.admissionStore, 'readRepairMessage').mockImplementationOnce(async (msgId, planner) => {
        const read = await readRepairMessage(msgId, planner);
        await stores.admissionStore.commitBundle({
            senderId: message.id.senderId,
            ...toALOutboundReadCommitFences({ originPeerId: message.id.senderId, msgId }, read),
            mutations: [{ kind: 'delete-pending-ack', originPeerId: message.id.senderId, msgId }],
            durableEffects: [],
            endedTimeoutEffectIds: [],
            endedSends: []
        });
        return read;
    });
}

async function readReceipt(stores: OutboundTestStores, message: ReturnType<typeof createOutboundMessage>) {
    return await stores.admissionStore.readPendingAck({ originPeerId: message.id.senderId, msgId: message.id.msgId });
}

function createDequeueResilience(): ResourceInboxResilience {
    const window = Temporal.Duration.from({ milliseconds: 500 });
    return ResourceInboxResilience.createDefault(new CircuitBreakerPolicy(10, window, window, window));
}

/** A planner whose every plan of a stored message is refused with `code`. */
function toRefusingPlanner(code: ReplanRefusal): ALOutboundPlanner<OutboundTestPayload> {
    return (msg) => ({
        msg,
        dropReason: `Refused ${code} on re-plan`,
        dropReasonCode: code,
        lane: 'volatile',
        preparedMessages: []
    });
}

function toRefusedFact(message: ReturnType<typeof createOutboundMessage>, code: ReplanRefusal): ALOutboundSettlementFact {
    return {
        kind: 'admission',
        msgId: message.id.msgId,
        traceId: message.id.traceId,
        verdict: { kind: 'refused', reason: code, detail: `Refused ${code} on re-plan` },
        trackedReceiptAlgo: 'none'
    };
}

/** The message stored as admitted durably, with a due `receiver` receipt when `withReceipt` asks for one. */
async function admitDurably(
    stores: OutboundTestStores,
    message: ReturnType<typeof createOutboundMessage>,
    withReceipt = false
): Promise<void> {
    const bundle = await readOutboundTestAdmission({
        store: stores.admissionStore,
        message,
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() }
    });
    const receipt = {
        kind: 'set-pending-ack' as const,
        originPeerId: message.id.senderId,
        snapshot: {
            msgId: message.id.msgId,
            mode: 'receiver' as const,
            expectedPeerIds: ['peer-1'],
            ackedPeerIds: [],
            outsideAudiencePeerIds: [],
            refusedPeers: [],
            timeoutMs: 2_000,
            maxAttempts: 3,
            attempts: 0,
            deadlineAtMs: 900,
            firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' as const }
        },
        expireAtTimestamp: message.constraints!.expiresAtMs!
    };
    await stores.admissionStore.commitBundle({
        ...bundle,
        mutations: withReceipt ? [...bundle.mutations, receipt] : bundle.mutations
    });
}

function createRetransmission(
    stores: OutboundTestStores,
    facts: ALOutboundSettlementFact[],
    planOutgoingMessage: ALOutboundPlanner<OutboundTestPayload>
): ALOutboundRepairRetransmission<OutboundTestPayload> {
    const record = (fact: ALOutboundSettlementFact): void => {
        facts.push(fact);
    };
    return new ALOutboundRepairRetransmission({
        admissionStore: stores.admissionStore,
        dispatchAdmission: new ALOutboundDispatchAdmission({
            transactionTimings: undefined,
            lane: 'durable',
            admissionStore: stores.admissionStore,
            toOutboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', Temporal.Now.instant()),
            decodePreparedMessage: decodeOutboundTestPayload,
            clock: { nowMs: Date.now },
            signAdmittedMessage: undefined,
            diagnostics: undefined,
            settlements: record
        }),
        clock: { nowMs: Date.now },
        planOutgoingMessage,
        planRepairMessage: undefined,
        relayForward: undefined,
        hopPeerIds: undefined,
        settlements: record
    });
}

function createRepairAdmission(
    stores: OutboundTestStores,
    facts: ALOutboundSettlementFact[],
    planOutgoingMessage: ALOutboundPlanner<OutboundTestPayload>
): ALOutboundRepairAdmission<OutboundTestPayload> {
    const clock = { nowMs: Date.now };
    return new ALOutboundRepairAdmission({
        transactionTimings: undefined,
        admissionStore: stores.admissionStore,
        controlAdmission: stores.admissionStore.createControlAdmission({
            port: createTestALOutboundWorkPort({ ...stores, nowMs: Date.now }),
            clock,
            settlements: (fact) => facts.push(fact),
            carrier: 'rtc',
            recipientAuthentication: { kind: 'carrier' },
            hopPeerIds: undefined,
            relayPeerId: undefined
        }),
        clock,
        planOutgoingMessage,
        planRepairMessage: undefined,
        hopPeerIds: undefined,
        relayPeerId: undefined,
        diagnostics: undefined,
        settlements: (fact) => facts.push(fact)
    });
}
