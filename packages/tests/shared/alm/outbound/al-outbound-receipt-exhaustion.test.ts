import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { createTestALOutboundWorkPort } from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOutboundPendingAckSnapshot } from '@shared/alm/al-runtime-state-snapshots.ts';
import type { ALOutboundPlanner } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOutboundSettlementFact } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { ALOutboundRepairAdmission } from '@shared/alm/outbound/al-outbound-repair-admission.ts';
import { toALOutboundReadCommitFences } from '@shared/alm/outbound/message-end/to-al-outbound-message-end-bundle.ts';
import { RetryableConflictError } from '@shared/resilience/try-with-policy.ts';

import {
    createDefaultOutboundTestStores,
    createOutboundMessage,
    readOutboundTestAdmission,
    type OutboundTestStores
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';
import { readPendingOutboundWorkKinds } from './outbound-timeline-test-fixture.ts';

interface ExhaustionFixture {
    readonly stores: OutboundTestStores;
    readonly message: ALMessage;
    readonly repair: ALOutboundRepairAdmission<OutboundTestPayload>;
    readonly facts: ALOutboundSettlementFact[];
}

type ReceiptRow = Omit<ALOutboundPendingAckSnapshot, 'msgId'>;

/** A `hop` receipt on two next hops, one confirmed, whose current window already closed. */
const SPENT_RECEIPT: ReceiptRow = {
    mode: 'hop',
    expectedPeerIds: ['peer-1', 'peer-2'],
    ackedPeerIds: ['peer-1'],
    outsideAudiencePeerIds: [],
    refusedPeers: [],
    timeoutMs: 2_000,
    maxAttempts: 3,
    attempts: 3,
    deadlineAtMs: 900,
    firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
};

/** The message on the durable lane with no copy to send: these cases run the receipt timer alone. */
const NO_COPY_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
    msg,
    dropReasonCode: undefined,
    lane: 'durable',
    preparedMessages: []
});

async function createExhaustionFixture(receipt: ReceiptRow): Promise<ExhaustionFixture> {
    const stores = createDefaultOutboundTestStores();
    const message = createOutboundMessage('receipt-exhaustion');
    const bundle = await readOutboundTestAdmission({
        store: stores.admissionStore,
        message: message,
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() }
    });
    await stores.admissionStore.commitBundle({
        ...bundle,
        mutations: [...bundle.mutations, {
            kind: 'set-pending-ack',
            originPeerId: message.id.senderId,
            snapshot: { msgId: message.id.msgId, ...receipt },
            expireAtTimestamp: message.constraints!.expiresAtMs!
        }]
    });
    const facts: ALOutboundSettlementFact[] = [];
    const clock = { nowMs: Date.now };
    const repair = new ALOutboundRepairAdmission({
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
        planOutgoingMessage: NO_COPY_PLANNER,
        planRepairMessage: undefined,
        hopPeerIds: undefined,
        relayPeerId: undefined,
        diagnostics: undefined,
        settlements: (fact) => facts.push(fact)
    });
    return { stores, message, repair, facts };
}

async function readReceipt(
    fixture: ExhaustionFixture
): Promise<ALOutboundPendingAckSnapshot | undefined> {
    return await fixture.stores.admissionStore.readPendingAck({
        originPeerId: fixture.message.id.senderId,
        msgId: fixture.message.id.msgId
    });
}

describe('the receipt budget runs out (Q6)', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('states receipt-exhausted once and keeps the row as its final snapshot in the commit that states it', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const fixture = await createExhaustionFixture(SPENT_RECEIPT);

        await fixture.repair.retryPendingAck(fixture.message.id.msgId);
        await fixture.repair.retryPendingAck(fixture.message.id.msgId);

        expect(fixture.facts).toEqual([{
            kind: 'receipt-exhausted',
            msgId: fixture.message.id.msgId,
            mode: 'hop',
            confirmedPeerIds: ['peer-1'],
            refusedPeerIds: [],
            unconfirmedPeerIds: ['peer-2'],
            outsideAudiencePeerIds: [],
            cause: 'budget',
            detail: 'The receipt ran out of retries after 3 of 3.',
            traceId: fixture.message.id.traceId
        }]);
        expect(await readReceipt(fixture)).toEqual({ msgId: fixture.message.id.msgId, ...SPENT_RECEIPT });
        expect((await fixture.stores.admissionStore.readStoredMessage(fixture.message.id.msgId))?.ended).toBe(true);
    });

    it('states nothing and keeps the row when the exhaustion commit conflicts, so the retried work settles it', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const fixture = await createExhaustionFixture(SPENT_RECEIPT);
        vi.spyOn(fixture.stores.admissionStore, 'commitBundle').mockResolvedValueOnce('conflict');

        await expect(fixture.repair.retryPendingAck(fixture.message.id.msgId)).rejects
            .toBeInstanceOf(RetryableConflictError);

        expect(fixture.facts).toEqual([]);
        expect(await readReceipt(fixture)).toBeDefined();
    });

    it('ends a receipt without retries at its first closed window', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const fixture = await createExhaustionFixture({
            ...SPENT_RECEIPT,
            maxAttempts: 0,
            attempts: 0
        });

        await fixture.repair.retryPendingAck(fixture.message.id.msgId);

        expect(fixture.facts.map((fact) => fact.kind)).toEqual(['receipt-exhausted']);
    });

    it('keeps retrying inside the budget and states nothing', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const fixture = await createExhaustionFixture({ ...SPENT_RECEIPT, attempts: 1 });

        await fixture.repair.retryPendingAck(fixture.message.id.msgId);

        expect(fixture.facts).toEqual([]);
        expect((await readReceipt(fixture))?.attempts).toBe(2);
    });
});

describe('the receipt timer of a message that has ended', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('clears a complete kept row at its closed window as it does for every complete row', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const fixture = await createExhaustionFixture({ ...SPENT_RECEIPT, ackedPeerIds: ['peer-1', 'peer-2'], attempts: 1 });
        await endMessage(fixture);

        await fixture.repair.retryPendingAck(fixture.message.id.msgId);

        expect(await readReceipt(fixture)).toBeUndefined();
        expect(fixture.facts).toEqual([]);
    });

    it('leaves an incomplete kept row as it is: no retry, no hint, no fact', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const fixture = await createExhaustionFixture({ ...SPENT_RECEIPT, attempts: 1 });
        await endMessage(fixture);
        const kept = await readReceipt(fixture);
        const work = await readPendingOutboundWorkKinds(fixture.stores, fixture.message.id.msgId);
        const version = await readSenderVersion(fixture);

        await fixture.repair.retryPendingAck(fixture.message.id.msgId);

        expect(await readReceipt(fixture)).toEqual(kept);
        expect(await readPendingOutboundWorkKinds(fixture.stores, fixture.message.id.msgId)).toEqual(work);
        expect(await readSenderVersion(fixture)).toBe(version);
        expect(fixture.facts).toEqual([]);
    });
});

/** The sender version, which every commit that fences the message's sender moves, the ACK window's among them. */
async function readSenderVersion(fixture: ExhaustionFixture): Promise<number | undefined> {
    return (await fixture.stores.admissionStore.readRepairMessage(fixture.message.id.msgId, NO_COPY_PLANNER)).clientRecord?.version;
}

/** Marks the message's stored row ended, as a terminal commit that keeps its receipt row does. */
async function endMessage(fixture: ExhaustionFixture): Promise<void> {
    const read = await fixture.stores.admissionStore.readRepairMessage(fixture.message.id.msgId, NO_COPY_PLANNER);
    expect(
        await fixture.stores.admissionStore.commitBundle({
            senderId: fixture.message.id.senderId,
            ...toALOutboundReadCommitFences({ originPeerId: fixture.message.id.senderId, msgId: fixture.message.id.msgId }, read),
            mutations: [{ kind: 'end-sent-message', stored: read.storedMessage! }],
            durableEffects: [],
            endedTimeoutEffectIds: [],
            endedSends: []
        })
    ).toBe('committed');
}
