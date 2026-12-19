import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    createInitialALDeliveryLifecycle,
    type ALDeliveryLifecycle,
    type ALDeliverySettlement
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { computeALDeliveryLifecycle } from '@shared/alm/delivery/compute-al-delivery-lifecycle.ts';
import { isALDeliveryAdmissionFallbackVerdict } from '@shared/alm/delivery/resolve-al-delivery-fallback-trigger.ts';
import { ALOutboundDispatchAdmission } from '@shared/alm/outbound/al-outbound-dispatch-admission.ts';
import type {
    ALOutboundSettlementEmitter,
    ALOutboundSettlementFact
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { computeALOutboundDispatch } from '@shared/alm/outbound/compute-al-outbound-dispatch.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    createDefaultOutboundTestStores,
    createOutboundCanonicalEntry,
    createOutboundMessage,
    type OutboundTestStores
} from './outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from './outbound-test-payload.ts';

describe('outbound admission verdict', () => {
    it('admits durably with the queued attempt count for a persisted plan with one prepared attempt', async () => {
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const message = createOutboundMessage('verdict-admitted-durable');
        const read = await store.readOutgoingMessage({
            msg: message,
            planner: () => ({
                msg: message,
                dropReasonCode: undefined,
                lane: 'durable',
                preparedMessages: [{ resourceId: 'first-attempt' }]
            }),
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const computed = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: Date.now(),
            intent: 'enqueue',
            phase: 'immediate',
            options: {}
        });

        expect(computed.verdict).toEqual({ kind: 'admitted', durable: true, queuedAttempts: 1 });
    });

    it('admits volatilely with the queued attempt count for a plan that does not persist', async () => {
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const message = createOutboundMessage('verdict-admitted-volatile');
        const read = await store.readOutgoingMessage({
            msg: message,
            planner: () => ({
                msg: message,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: [{ resourceId: 'first-attempt' }]
            }),
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const computed = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: Date.now(),
            intent: 'enqueue',
            phase: 'immediate',
            options: {}
        });

        expect(computed.verdict).toEqual({ kind: 'admitted', durable: false, queuedAttempts: 1 });
    });

    // A dequeue attempt (unlike enqueue) has no later worker to await: no prepared recipient and no
    // persistence request together mean the message truly has nowhere to go right now.
    it('is unroutable with no-route for a dequeue attempt with no prepared attempts and no persistence', async () => {
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const message = createOutboundMessage('verdict-no-route');
        const read = await store.readOutgoingMessage({
            msg: message,
            planner: () => ({ msg: message, dropReasonCode: undefined, lane: 'volatile', preparedMessages: [] }),
            observedCanonicalEntry: undefined,
            intent: 'dequeue',
            stampsAppliedSupersedence: false
        });
        const computed = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: Date.now(),
            intent: 'dequeue',
            phase: 'dequeue',
            options: {}
        });

        expect(computed.verdict).toEqual({
            kind: 'unroutable',
            reason: 'no-route',
            detail: `No outbound transport route for message ${message.id.msgId}`
        });
    });

    it('is expired when the message deadline has already elapsed', async () => {
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const message = createOutboundMessage('verdict-expired', { ttlMs: 1_000 });
        const read = await store.readOutgoingMessage({
            msg: message,
            planner: () => ({ msg: message, dropReasonCode: undefined, lane: 'durable', preparedMessages: [] }),
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const computed = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: Date.now() + 1_000_000,
            intent: 'enqueue',
            phase: 'immediate',
            options: {}
        });

        expect(computed.verdict).toEqual({ kind: 'expired', detail: 'Message expired or is too stale' });
    });

    it('is refused as unauthorized when the planner drops the message with that code', async () => {
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const message = createOutboundMessage('verdict-unauthorized');
        const read = await store.readOutgoingMessage({
            msg: message,
            planner: () => ({
                msg: message,
                dropReason: 'Sender is not a room member',
                dropReasonCode: 'unauthorized',
                lane: 'volatile',
                preparedMessages: []
            }),
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const computed = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: Date.now(),
            intent: 'enqueue',
            phase: 'immediate',
            options: {}
        });

        expect(computed.verdict).toEqual({
            kind: 'refused',
            reason: 'unauthorized',
            detail: 'Sender is not a room member'
        });
    });

    it('is refused as no-publish-grant when the planner drops a revoked publisher\'s message, and hands nothing over', async () => {
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const message = createOutboundMessage('verdict-no-publish-grant');
        const read = await store.readOutgoingMessage({
            msg: message,
            planner: () => ({
                msg: message,
                dropReason: 'The origin no longer holds publish',
                dropReasonCode: 'no-publish-grant',
                lane: 'volatile',
                preparedMessages: []
            }),
            observedCanonicalEntry: undefined,
            intent: 'repair',
            stampsAppliedSupersedence: false
        });
        const computed = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: Date.now(),
            intent: 'repair',
            phase: 'immediate',
            options: {}
        });

        expect(computed.verdict).toStrictEqual({
            kind: 'refused',
            reason: 'no-publish-grant',
            detail: 'The origin no longer holds publish'
        });
        expect(isALDeliveryAdmissionFallbackVerdict(computed.verdict)).toBe(false);
    });

    it('is refused as capacity when the planner drops the message with that code, and hands nothing over (D78, C1)', async () => {
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const message = createOutboundMessage('verdict-capacity');
        const read = await store.readOutgoingMessage({
            msg: message,
            planner: () => ({
                msg: message,
                dropReason: 'The session is over its volatile bound.',
                dropReasonCode: 'capacity',
                lane: 'volatile',
                preparedMessages: []
            }),
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const computed = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: Date.now(),
            intent: 'enqueue',
            phase: 'immediate',
            options: {}
        });

        expect(computed.verdict).toStrictEqual({
            kind: 'refused',
            reason: 'capacity',
            detail: 'The session is over its volatile bound.'
        });
        expect(isALDeliveryAdmissionFallbackVerdict(computed.verdict)).toBe(false);
    });

    it('is refused as capacity with the limit the session volatile ledger names', async () => {
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const message = createOutboundMessage('verdict-capacity-tracks');
        const read = await store.readOutgoingMessage({
            msg: message,
            planner: () => ({
                msg: message,
                dropReason: 'The session\'s volatile bound refused the send (tracks).',
                dropReasonCode: 'capacity',
                capacityLimit: 'tracks',
                lane: 'volatile',
                preparedMessages: []
            }),
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const computed = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: Date.now(),
            intent: 'enqueue',
            phase: 'immediate',
            options: {}
        });

        expect(computed.verdict).toEqual({
            kind: 'refused',
            reason: 'capacity',
            limit: 'tracks',
            detail: 'The session\'s volatile bound refused the send (tracks).'
        });
    });

    it('is refused as congested when the planner drops the message for carrier backpressure, and hands it over', async () => {
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const message = createOutboundMessage('verdict-congested');
        const read = await store.readOutgoingMessage({
            msg: message,
            planner: () => ({
                msg: message,
                dropReason: 'Carrier backpressure dropped the send',
                dropReasonCode: 'congested',
                congestionDrop: { cause: 'backpressured', priority: 0 },
                lane: 'volatile',
                preparedMessages: []
            }),
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const computed = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: Date.now(),
            intent: 'enqueue',
            phase: 'immediate',
            options: {}
        });

        expect(computed.verdict).toStrictEqual({
            kind: 'refused',
            reason: 'congested',
            detail: 'Carrier backpressure dropped the send'
        });
        expect(isALDeliveryAdmissionFallbackVerdict(computed.verdict)).toBe(true);
    });

    it('is deferred as not-yet-in-sync when the planner drops the message with that code', async () => {
        const stores = createDefaultOutboundTestStores();
        const store = stores.admissionStore;
        const message = createOutboundMessage('verdict-not-yet-in-sync');
        const read = await store.readOutgoingMessage({
            msg: message,
            planner: () => ({
                msg: message,
                dropReason: 'Awaiting room snapshot authority',
                dropReasonCode: 'not-yet-in-sync',
                lane: 'volatile',
                preparedMessages: []
            }),
            observedCanonicalEntry: undefined,
            intent: 'enqueue',
            stampsAppliedSupersedence: true
        });
        const computed = computeALOutboundDispatch({
            read,
            outboxEntry: createOutboundCanonicalEntry(store, read.msg, Temporal.Now.instant()),
            dispatchAtMs: Date.now(),
            intent: 'enqueue',
            phase: 'immediate',
            options: {}
        });

        expect(computed.verdict).toEqual({
            kind: 'deferred',
            reason: 'not-yet-in-sync',
            detail: 'Awaiting room snapshot authority'
        });
    });

    it('is duplicate when a persistent message is committed a second time', async () => {
        const stores = createDefaultOutboundTestStores();
        const admission = createTestOutboundDispatchAdmission(stores);
        const message = createOutboundMessage('verdict-duplicate');
        const planner = () => ({
            msg: message,
            dropReasonCode: undefined,
            lane: 'durable' as const,
            preparedMessages: [] as readonly OutboundTestPayload[]
        });
        const commitInput = {
            msg: message,
            batchPredecessorSeqs: [],
            planner,
            intent: 'enqueue' as const,
            phase: 'immediate' as const,
            origin: 'send' as const,
            options: {},
            repairHint: undefined
        };

        const first = await admission.commit(commitInput);
        expect(first.committed).toBe(true);
        const second = await admission.commit(commitInput);

        expect(second.computed.verdict).toEqual({ kind: 'duplicate' });
        admission.dispose();
    });

    it('is superseded when an older ordered message is committed after a newer one', async () => {
        const stores = createDefaultOutboundTestStores();
        const admission = createTestOutboundDispatchAdmission(stores);
        const supersedenceTracking = { enabled: true, algo: 'latest-wins' as const, key: 'verdict-presence' };
        const newer = { ...createOutboundMessage('verdict-newer'), ordering: { orderingKey: 'presence', epoch: 0, seq: 2 } };
        const older = { ...createOutboundMessage('verdict-older'), ordering: { orderingKey: 'presence', epoch: 0, seq: 1 } };
        const toPlan = (msg: typeof newer) => () => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable' as const,
            preparedMessages: [] as readonly OutboundTestPayload[],
            supersedenceTracking
        });

        const first = await admission.commit({
            msg: newer,
            batchPredecessorSeqs: [],
            planner: toPlan(newer),
            intent: 'enqueue',
            phase: 'immediate',
            origin: 'send',
            options: {},
            repairHint: undefined
        });
        expect(first.committed).toBe(true);
        const second = await admission.commit({
            msg: older,
            batchPredecessorSeqs: [],
            planner: toPlan(older),
            intent: 'enqueue',
            phase: 'immediate',
            origin: 'send',
            options: {},
            repairHint: undefined
        });

        expect(second.computed.verdict).toEqual({
            kind: 'superseded',
            detail: `Skipping superseded outbound message ${older.id.msgId}`
        });
        admission.dispose();
    });

    it('states a predecessor superseded once across its replacement\'s enqueue and dequeue commits', async () => {
        const stores = createDefaultOutboundTestStores();
        const facts: ALOutboundSettlementFact[] = [];
        const admission = createTestOutboundDispatchAdmission(stores, (fact) => facts.push(fact));
        const old = createOutboundMessage('verdict-replaced');
        const replacement = createOutboundMessage('verdict-replacing');

        expect((await admission.commit(toSupersedingCommit(old, undefined, 'enqueue'))).committed).toBe(true);
        expect((await admission.commit(toSupersedingCommit(replacement, old.id.msgId, 'enqueue'))).committed).toBe(true);
        // The dequeue commit rewrites the predecessor's replacement row over a predecessor already superseded.
        expect((await admission.commit(toSupersedingCommit(replacement, old.id.msgId, 'dequeue'))).committed).toBe(true);

        expect(facts).toEqual([toSupersededFact(old, replacement)]);
        const lifecycle = toSupersededLifecycle(old, facts);
        expect(lifecycle.state).toBe('superseded');
        expect(lifecycle.lateSettlementCount).toBe(0);
        admission.dispose();
    });

    it('states nothing for an already superseded predecessor a later replacement names again', async () => {
        const stores = createDefaultOutboundTestStores();
        const facts: ALOutboundSettlementFact[] = [];
        const admission = createTestOutboundDispatchAdmission(stores, (fact) => facts.push(fact));
        const first = createOutboundMessage('verdict-first');
        const second = createOutboundMessage('verdict-second');
        const third = createOutboundMessage('verdict-third');

        expect((await admission.commit(toSupersedingCommit(first, undefined, 'enqueue'))).committed).toBe(true);
        expect((await admission.commit(toSupersedingCommit(second, undefined, 'enqueue'))).committed).toBe(true);
        // `second` already replaced `first`; naming `first` again moves only the pointer off `second`.
        expect((await admission.commit(toSupersedingCommit(third, first.id.msgId, 'enqueue'))).committed).toBe(true);

        expect(facts).toEqual([toSupersededFact(first, second), toSupersededFact(second, third)]);
        const lifecycle = toSupersededLifecycle(first, facts);
        expect(lifecycle.state).toBe('superseded');
        expect(lifecycle.lateSettlementCount).toBe(0);
        admission.dispose();
    });
});

function toSupersedingCommit(
    msg: ALMessage,
    replacesMsgId: string | undefined,
    intent: 'enqueue' | 'dequeue'
): ALOutboundDispatchAdmission.Input<OutboundTestPayload> {
    return {
        msg,
        batchPredecessorSeqs: [],
        planner: (planned) => ({
            msg: planned,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [],
            supersedenceTracking: { enabled: true, algo: 'latest-wins', key: 'verdict-slot', replacesMsgId }
        }),
        intent,
        phase: intent === 'enqueue' ? 'immediate' : 'dequeue',
        origin: intent === 'enqueue' ? 'send' : 'drain',
        options: {},
        repairHint: undefined
    };
}

function toSupersededFact(predecessor: ALMessage, replacement: ALMessage): ALOutboundSettlementFact {
    return {
        kind: 'superseded',
        msgId: predecessor.id.msgId,
        replacementMsgId: replacement.id.msgId,
        detail: 'A newer message replaced this one at its admission.',
        traceId: replacement.id.traceId
    };
}

/** The lifecycle a registry reduces for one message from the superseded facts its owner stated. */
function toSupersededLifecycle(
    message: ALMessage,
    facts: readonly ALOutboundSettlementFact[]
): ALDeliveryLifecycle {
    const settlements = facts.flatMap((fact): ALDeliverySettlement[] =>
        fact.kind === 'superseded' && fact.msgId === message.id.msgId
            ? [{
                kind: 'superseded',
                msgId: fact.msgId,
                carrier: 'ws',
                atMs: 0,
                replacementMsgId: fact.replacementMsgId,
                detail: fact.detail,
                traceId: 'trace-outbound-admission-verdict'
            }]
            : []
    );
    return settlements.reduce(
        computeALDeliveryLifecycle,
        createInitialALDeliveryLifecycle({
            msgId: message.id.msgId,
            typeId: message.payload.typeId,
            ackMode: 'receiver',
            receiptAlgo: 'receiver',
            expiresAtMs: undefined,
            submittedAtMs: 0
        })
    );
}

function createTestOutboundDispatchAdmission(
    stores: OutboundTestStores,
    settlements: ALOutboundSettlementEmitter = () => {}
): ALOutboundDispatchAdmission<OutboundTestPayload> {
    return new ALOutboundDispatchAdmission<OutboundTestPayload>({
        transactionTimings: undefined,
        lane: 'durable',
        admissionStore: stores.admissionStore,
        toOutboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'outbox', Temporal.Now.instant()),
        decodePreparedMessage: decodeOutboundTestPayload,
        clock: { nowMs: Date.now },
        signAdmittedMessage: undefined,
        diagnostics: undefined,
        settlements
    });
}
