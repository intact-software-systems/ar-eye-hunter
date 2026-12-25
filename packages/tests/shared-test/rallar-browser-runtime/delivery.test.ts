import 'fake-indexeddb/auto';
import {
    beforeEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import type {
    BlackBoxRallarDeliveryObservation,
    BlackBoxRallarMessageReplayInput,
    BlackBoxRallarMessageSendInput
} from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-operation-contracts.ts';
import type { BlackBoxRallarRuntime } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-runtime-contract.ts';
import { requireBlackBoxRallarInput } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/decode-black-box-rallar-command-input.ts';
import { BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/messaging/black-box-rallar-delivery-error-message-prefixes.ts';
import { decodeBlackBoxRallarMessageSendInput } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/messaging/decode-black-box-rallar-message-send-input.ts';
import { createSpaBrowserRallarRuntime } from '@shared-test/rallar-bb-test/browser-rallar-runtime-bridge.ts';
import type { RallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/browser/browser-command-contracts.ts';
import { createAlmConformanceRecipes } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import { BROWSER_DELIVERY_RETENTION } from '@shared-web/browser/composition/browser-delivery-composition.ts';
import type { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import type { RallarMessagePayload } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarMessage, RallarMessageHandle } from '@shared-web/browser/rallar.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { AL_DELIVERY_STATES, type ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { resolveALDeliveryReceiptAlgo } from '@shared/alm/delivery/resolve-al-delivery-receipt-algo.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import { AL_ADMISSION_SCHEMA_ID } from '@shared/alm/open-indexed-db-admission-database.ts';
import { createALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { toALOutboundWorkType } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { RallarValidationError } from '@shared/api/rallar-validation.ts';
import { createCountingIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import { createBrowserMessageSenderFixture } from '../../shared-web/messages/browser-message-sender-fixture.ts';
import {
    createDefaultOutboundTestRuntime,
    holdOutboundClaims,
    loseOutboundCommitAttempts,
    runOutboundWorkTask
} from '../../shared/alm/outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload } from '../../shared/alm/outbound-test-payload.ts';
import {
    events,
    facade,
    loadRuntime,
    resetFacade
} from './browser-rallar-runtime-test-harness.ts';
import { openFacadeDelivery, toRoomRosterSession } from './browser-runtime-facade-test-double.ts';
import { requireMessageSendHandle } from './require-message-send-handle.ts';

interface DeliveryFixture {
    readonly registry: BrowserRallarDeliveryRegistry;
    readonly handle: RallarMessageHandle;
    readonly msgId: string;
}

interface RtcRecipeRuntime {
    readonly native: BlackBoxRallarRuntime;
    readonly runtime: RallarBlackBoxBrowserTestRuntime;
}

const connection = {
    connection: 'aliceAlm',
    actor: 'alice',
    roomId: 'room-1',
    rallar: {
        apiBaseUrl: 'https://api.example.test',
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        username: 'alice',
        password: 'secret'
    }
};
const send = { connection: 'aliceAlm', carrier: 'ws' as const, typeId: 'alm.conformance', payload: { n: 1 }, handleId: 'h-1', timeoutMs: 100 };
const query = { connection: 'aliceAlm', handleId: 'h-1' };
const unknownObservation = {
    state: 'unobservable',
    submitted: false,
    attempts: 0,
    attemptOutcomes: [],
    attemptCarriers: [],
    attemptRefusalReasons: [],
    relayRejection: undefined,
    carrierFallback: undefined,
    failure: undefined,
    confirmedHopPeerIds: [],
    unconfirmedHopPeerIds: [],
    receiptMode: undefined,
    expectedRecipientPeerIds: [],
    confirmedRecipientPeerIds: [],
    unconfirmedRecipientPeerIds: [],
    refusedRecipientPeerIds: [],
    outsideAudienceRecipientPeerIds: [],
    reason: undefined,
    backpressured: false,
    enqueued: false
};

/** Own the connection before any subsequent fixture setup or connect can fail. */
async function loadDeliveryRuntime(): Promise<BlackBoxRallarRuntime> {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    return runtime;
}

function openDelivery(verdict: ALDeliveryAdmissionVerdict | undefined): DeliveryFixture {
    const handle = openFacadeDelivery('ws', verdict);
    return { registry: facade.deliveries, handle, msgId: handle.msgId };
}

function sendThroughProductionSender(maxPayloadBytes: number): void {
    const sender = createBrowserMessageSenderFixture(maxPayloadBytes, facade.deliveries).sender;
    facade.behavior.typedSend.mockImplementation(async (payload) =>
        await sender.sendWs({ typeId: 'alm.conformance', topicId: 'room.conformance', payload }, undefined)
    );
}

/** One live send per registry entry, so the send before them is the oldest one the registry evicts. */
async function sendPastTheEntryBound(runtime: BlackBoxRallarRuntime): Promise<void> {
    for (let index = 0; index < BROWSER_DELIVERY_RETENTION.maxEntries; index += 1) {
        await runtime.sendMessage({ ...send, handleId: `h-${index}`, payload: index });
    }
}

async function readEveryLedgerView(
    runtime: BlackBoxRallarRuntime,
    handleId: string
): Promise<readonly BlackBoxRallarDeliveryObservation[]> {
    const handle = { connection: 'aliceAlm', handleId };
    return [
        await runtime.observeDelivery({ ...handle, state: ['acknowledged'], timeoutMs: 100 }),
        await runtime.readReceipts(handle),
        await runtime.cancelDelivery(handle)
    ];
}

beforeEach(() => {
    onTestFinished(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });
    resetFacade();
    const registry = facade.deliveries;
    onTestFinished(() => registry.releaseAll());
    vi.useFakeTimers();
});
it('states the sent message\'s own deadline on send_completed, and leaves the command\'s result as it was', async () => {
    const runtime = await loadDeliveryRuntime();
    const delivery = openDelivery({ kind: 'admitted', durable: true, queuedAttempts: 1 });
    const lifecycle = { ...delivery.handle.lifecycle(), expiresAtMs: 1_900_000 };
    facade.behavior.typedSend.mockResolvedValue({
        ...delivery.handle,
        wait: async () => ({ status: 'settled' as const, lifecycle })
    });
    await runtime.connect(connection);

    const result = await runtime.sendMessage(send);

    expect(events.find((event) => event.topic === 'rallar.browser.messages.send_completed')?.data)
        .toEqual({ ...result, expiresAtMs: 1_900_000 });
    expect(result).not.toHaveProperty('expiresAtMs');
});
it('projects queued, submitted and acknowledged evidence without bridging settlements', async () => {
    const runtime = await loadDeliveryRuntime();
    const delivery = openDelivery({ kind: 'admitted', durable: true, queuedAttempts: 1 });
    facade.behavior.typedSend.mockResolvedValue({ ...delivery.handle, traceId: 'trace-send-1', corrId: 'corr-send-1' });
    await runtime.connect(connection);
    expect(await runtime.sendMessage(send)).toEqual({
        handleId: 'h-1',
        msgId: delivery.msgId,
        carrier: 'ws',
        status: 'queued',
        reason: undefined,
        traceId: 'trace-send-1',
        corrId: 'corr-send-1'
    });
    expect(await runtime.observeDelivery({ ...query, state: ['queued'], timeoutMs: 100 })).toEqual({
        handleId: 'h-1',
        state: 'queued',
        submitted: false,
        attempts: 0,
        attemptOutcomes: [],
        attemptCarriers: [],
        attemptRefusalReasons: [],
        relayRejection: undefined,
        confirmedHopPeerIds: [],
        unconfirmedHopPeerIds: [],
        receiptMode: undefined,
        expectedRecipientPeerIds: [],
        confirmedRecipientPeerIds: [],
        unconfirmedRecipientPeerIds: [],
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: [],
        reason: undefined,
        backpressured: false,
        enqueued: true
    });
    const before = events.slice();
    delivery.registry.record({
        kind: 'attempt-started',
        msgId: delivery.msgId,
        carrier: 'ws',
        atMs: Date.now(),
        attemptId: 'attempt-1',
        traceId: 'trace-delivery'
    });
    delivery.registry.record({
        kind: 'attempt-settled',
        msgId: delivery.msgId,
        carrier: 'ws',
        atMs: Date.now(),
        attemptId: 'attempt-1',
        outcome: 'sent',
        submissionAttempted: true,
        detail: undefined,
        willRetry: false,
        traceId: 'trace-delivery'
    });
    expect(await runtime.observeDelivery({ ...query, state: ['transport-accepted'], timeoutMs: 100 })).toMatchObject({
        state: 'transport-accepted',
        submitted: true,
        attempts: 1,
        attemptOutcomes: ['sent']
    });
    delivery.registry.record({
        kind: 'acknowledgement',
        msgId: delivery.msgId,
        carrier: 'ws',
        atMs: Date.now(),
        mode: 'receiver',
        confirmedHopPeerIds: ['peer-1', 'peer-2'],
        unconfirmedHopPeerIds: ['peer-3'],
        expectedRecipientPeerIds: ['peer-1', 'peer-2', 'peer-3'],
        confirmedRecipientPeerIds: ['peer-1', 'peer-2'],
        unconfirmedRecipientPeerIds: ['peer-3'],
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: [],
        complete: false,
        traceId: 'trace-delivery'
    });
    expect(await runtime.readReceipts(query)).toMatchObject({
        state: 'transport-accepted',
        confirmedHopPeerIds: ['peer-1', 'peer-2'],
        unconfirmedHopPeerIds: ['peer-3'],
        receiptMode: 'receiver',
        expectedRecipientPeerIds: ['peer-1', 'peer-2', 'peer-3'],
        confirmedRecipientPeerIds: ['peer-1', 'peer-2'],
        unconfirmedRecipientPeerIds: ['peer-3'],
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: [],
        attempts: 1
    });
    delivery.registry.record({
        kind: 'acknowledgement',
        msgId: delivery.msgId,
        carrier: 'ws',
        atMs: Date.now(),
        mode: 'receiver',
        confirmedHopPeerIds: ['peer-1', 'peer-2', 'peer-3'],
        unconfirmedHopPeerIds: [],
        expectedRecipientPeerIds: ['peer-1', 'peer-2', 'peer-3'],
        confirmedRecipientPeerIds: ['peer-1', 'peer-2', 'peer-3'],
        unconfirmedRecipientPeerIds: [],
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: [],
        complete: true,
        traceId: 'trace-delivery'
    });
    expect(await runtime.readReceipts(query)).toMatchObject({
        state: 'acknowledged',
        confirmedRecipientPeerIds: ['peer-1', 'peer-2', 'peer-3'],
        unconfirmedRecipientPeerIds: []
    });
    delivery.registry.record({
        kind: 'relay-rejected',
        msgId: delivery.msgId,
        carrier: 'ws',
        atMs: Date.now(),
        relayRejection: { relay: 'trusted-server', reason: 'resync-required' },
        detail: 'The server relay refused the message: resync-required.',
        traceId: 'trace-delivery'
    });
    expect(await runtime.readReceipts(query)).toMatchObject({
        state: 'acknowledged',
        relayRejection: { relay: 'trusted-server', reason: 'resync-required' }
    });
    expect(events).toEqual(before);
});

it('projects the carrier of every settled attempt beside its outcome, in attempt order (D56)', async () => {
    const runtime = await loadDeliveryRuntime();
    const delivery = openDelivery({ kind: 'admitted', durable: false, queuedAttempts: 1 });
    facade.behavior.typedSend.mockResolvedValue(delivery.handle);
    await runtime.connect(connection);
    await runtime.sendMessage(send);
    const settleAttempt = (
        carrier: ALDeliveryCarrier,
        attemptId: string,
        outcome: 'not-ready' | 'sent'
    ) => {
        delivery.registry.record({
            kind: 'attempt-started',
            msgId: delivery.msgId,
            carrier,
            atMs: Date.now(),
            attemptId,
            traceId: 'trace-delivery'
        });
        delivery.registry.record({
            kind: 'attempt-settled',
            msgId: delivery.msgId,
            carrier,
            atMs: Date.now(),
            attemptId,
            outcome,
            submissionAttempted: outcome === 'sent',
            detail: undefined,
            willRetry: outcome === 'not-ready',
            traceId: 'trace-delivery'
        });
    };

    settleAttempt('rtc', 'rtc-attempt', 'not-ready');
    settleAttempt('ws', 'ws-attempt', 'sent');

    expect(await runtime.readReceipts(query)).toMatchObject({
        attempts: 2,
        attemptOutcomes: ['not-ready', 'sent'],
        attemptCarriers: ['rtc', 'ws']
    });
});

it('projects the reason of a refused admission leg the fallback carrier took over, beside its row (D185)', async () => {
    const runtime = await loadDeliveryRuntime();
    const delivery = openDelivery({ kind: 'admitted', durable: false, queuedAttempts: 1 });
    facade.behavior.typedSend.mockResolvedValue(delivery.handle);
    await runtime.connect(connection);
    await runtime.sendMessage(send);
    delivery.registry.record({
        kind: 'carrier-refused',
        msgId: delivery.msgId,
        carrier: 'rtc',
        atMs: Date.now(),
        reason: 'congested',
        detail: 'Carrier backpressure dropped the send',
        traceId: 'trace-delivery'
    });
    delivery.registry.record({
        kind: 'attempt-started',
        msgId: delivery.msgId,
        carrier: 'ws',
        atMs: Date.now(),
        attemptId: 'ws-attempt',
        traceId: 'trace-delivery'
    });
    delivery.registry.record({
        kind: 'attempt-settled',
        msgId: delivery.msgId,
        carrier: 'ws',
        atMs: Date.now(),
        attemptId: 'ws-attempt',
        outcome: 'sent',
        submissionAttempted: true,
        detail: undefined,
        willRetry: false,
        traceId: 'trace-delivery'
    });

    expect(await runtime.readReceipts(query)).toMatchObject({
        attempts: 2,
        attemptOutcomes: ['refused', 'sent'],
        attemptCarriers: ['rtc', 'ws'],
        attemptRefusalReasons: ['congested'],
        carrierFallback: undefined
    });
});

it('cancels owner attempts, preserves handles on reconnect and ends waits on an unrequested terminal state', async () => {
    const runtime = await loadDeliveryRuntime();
    const delivery = openDelivery({ kind: 'admitted', durable: true, queuedAttempts: 1 });
    facade.behavior.typedSend.mockResolvedValue(delivery.handle);
    await runtime.connect(connection);
    await runtime.sendMessage(send);
    await runtime.close();
    await runtime.connect(connection);
    const observing = runtime.observeDelivery({ ...query, state: ['acknowledged'], timeoutMs: 100 });
    void observing.catch(() => {});
    onTestFinished(async () => {
        facade.deliveries.releaseAll();
        await Promise.allSettled([observing]);
    });
    expect(await runtime.cancelDelivery(query)).toMatchObject({ state: 'cancelled' });
    expect(facade.records.cancelledMessageIds).toEqual([delivery.msgId]);
    expect(await observing).toMatchObject({ state: 'cancelled' });
    expect(await runtime.readReceipts(query)).toMatchObject({ state: 'cancelled' });
    const reloaded = await loadDeliveryRuntime();
    for (const operation of ['observeDelivery', 'cancelDelivery', 'readReceipts'] as const) {
        expect(await reloaded[operation]({ ...query, state: ['acknowledged'], timeoutMs: 100 })).toEqual({
            handleId: 'h-1',
            ...unknownObservation
        });
    }
});

it('observes a retained pending admission without storage reads and wakes on the outbound replay settlement', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const runtime = await loadDeliveryRuntime();
    const fixture = createBrowserMessageSenderFixture(64, facade.deliveries);
    const observer = createCountingIndexedDbOperationObserver();
    const backend = new IndexedDbAdmissionBackend({
        schemaId: AL_ADMISSION_SCHEMA_ID,
        onStorageReset: () => {},
        dbName: `pending-observation-${crypto.randomUUID()}`,
        storeName: 'entries',
        nowMs: Date.now,
        workNowMs: Date.now,
        newWriteToken: crypto.randomUUID.bind(crypto),
        observer
    });
    const admissionStore = createALOutboundAdmissionStore({
        nowMs: Date.now,
        canonicalScope: 'pending-observation',
        decodePrepared: decodeOutboundTestPayload,
        namespace: 'pending-observation',
        backend,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention()
    });
    const stores = { admissionStore, workQueue: backend.workQueue };
    const claims = holdOutboundClaims(stores);
    const outbound = createDefaultOutboundTestRuntime({
        queueEngine: new InboxOutboxEngine(),
        stores,
        carrier: 'ws',
        settlements: (settlement) => fixture.registry.record(settlement),
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ kind: 'send' }]
        }),
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    const carrierAdmission = Promise.withResolvers<ALOutboundEnqueueResult>();
    vi.mocked(fixture.middleware.middleware.webSocketQueueBox.enqueueOutboxIfAbsent).mockImplementation(async (message) => {
        // Another commit of the message lands before each of its attempts, so every attempt loses its message's fence.
        loseOutboundCommitAttempts(admissionStore);
        const result = await outbound.enqueueIfAbsent(message);
        carrierAdmission.resolve(result);
        return result;
    });
    facade.behavior.typedSend.mockImplementation(async (payload, options) =>
        await fixture.sender.sendTyped({ ...options, ack: 'receiver', typeId: 'alm.conformance', topicId: 'room.conformance', payload }, undefined)
    );
    await runtime.connect(connection);
    const sending = runtime.sendMessage({ ...send, timeoutMs: 37, ttlMs: 60_000 });
    void sending.catch(() => {});
    onTestFinished(async () => {
        facade.deliveries.releaseAll();
        try {
            await runtime.close();
        }
        finally {
            await Promise.allSettled([sending]);
        }
    });
    // The last of its attempts waits the commit retry's jittered pause, at most 15 ms of the fake clock.
    let carrierAdmitted = false;
    void carrierAdmission.promise.then(() => {
        carrierAdmitted = true;
    });
    while (!carrierAdmitted) {
        await vi.advanceTimersByTimeAsync(1);
    }
    const admission = await carrierAdmission.promise;
    expect(admission.verdict).toEqual({ kind: 'pending' });
    await vi.advanceTimersByTimeAsync(0);
    expect(await runtime.readReceipts(query)).toMatchObject({ state: 'submitted', attempts: 0, enqueued: false });
    expect(await admissionStore.readSentMessage(admission.message.id.msgId)).toBeUndefined();
    const retained = await Promise.all((await backend.workQueue.getAllKeys()).map(async (key) => {
        const entry = await backend.workQueue.getItem(key);
        return entry?.typeId === toALOutboundWorkType('pending-observation')
            ? (await admissionStore.readWorkSnapshot(entry, undefined)).payload
            : undefined;
    }));
    expect(retained).toContainEqual(
        expect.objectContaining({ kind: 'admit-message', message: expect.objectContaining({ msgId: admission.message.id.msgId }) })
    );
    const storageBefore = observer.getCounts();
    expect(storageBefore.byKind.read).toBeGreaterThan(0);
    expect(storageBefore.byKind.write).toBeGreaterThan(0);
    expect(storageBefore.byKind['work-read']).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(37);
    expect(await sending).toMatchObject({ status: 'submitted' });
    const observing = runtime.observeDelivery({ ...query, state: ['acknowledged'], timeoutMs: 100 });
    void observing.catch(() => {});
    onTestFinished(async () => {
        facade.deliveries.releaseAll();
        await Promise.allSettled([observing]);
    });
    const timedOut = expect(observing).rejects.toThrow('Delivery handle h-1 did not reach [acknowledged]; last state submitted');
    await vi.advanceTimersByTimeAsync(100);
    await timedOut;
    expect(observer.getCounts()).toEqual(storageBefore);
    const replayed = runtime.observeDelivery({ ...query, state: ['queued'], timeoutMs: 1_000 });
    void replayed.catch(() => {});
    onTestFinished(async () => {
        facade.deliveries.releaseAll();
        await Promise.allSettled([replayed]);
    });
    let settled = false;
    void replayed.then(() => {
        settled = true;
    }, () => {});
    await vi.advanceTimersByTimeAsync(50);
    expect(settled).toBe(false);
    expect(observer.getCounts()).toEqual(storageBefore);
    await claims.release(outbound);
    await runOutboundWorkTask(outbound);
    expect(settled).toBe(true);
    expect(await replayed).toMatchObject({ state: 'queued', enqueued: true });
    expect(await admissionStore.readSentMessage(admission.message.id.msgId)).toBeDefined();
    expect(observer.getCounts().total).toBeGreaterThan(storageBefore.total);
    expect(await runtime.readReceipts(query)).toMatchObject({ enqueued: true });
});

it.each(AL_DELIVERY_STATES)('decodes the shared %s state and returns a lost observation', async (state) => {
    const runtime = await loadDeliveryRuntime();
    expect(await runtime.observeDelivery({ ...query, state: [state], timeoutMs: 0 })).toMatchObject({ state: 'unobservable' });
});

it('projects the real rejected handle and preserves its reason', async () => {
    const runtime = await loadDeliveryRuntime();
    sendThroughProductionSender(8);
    await runtime.connect(connection);
    expect(await runtime.sendMessage({ ...send, payload: { text: 'too large' } })).toMatchObject({
        msgId: expect.any(String),
        status: 'rejected',
        reason: 'Payload exceeds 8 bytes.'
    });
    expect(await runtime.readReceipts(query)).toMatchObject({ state: 'rejected', reason: 'Payload exceeds 8 bytes.', attempts: 0 });
});

it.each([new Error('ws lane closed'), new RallarValidationError('Invalid payload.', [])])(
    'propagates pre-envelope errors without inventing a ledger entry: %s',
    async (error) => {
        const runtime = await loadDeliveryRuntime();
        facade.behavior.typedSend.mockRejectedValue(error);
        await runtime.connect(connection);
        await expect(runtime.sendMessage(send)).rejects.toThrow(error);
        expect(await runtime.readReceipts(query)).toMatchObject({ state: 'unobservable', attempts: 0 });
    }
);

it('projects a durable admission as enqueued and a queued admission as queued', async () => {
    const runtime = await loadDeliveryRuntime();
    const delivery = openDelivery({ kind: 'admitted', durable: true, queuedAttempts: 1 });
    facade.behavior.typedSend.mockResolvedValue(delivery.handle);
    await runtime.connect(connection);
    await runtime.sendMessage(send);

    expect(await runtime.readReceipts(query)).toMatchObject({ state: 'queued', enqueued: true, backpressured: false });
});

it('replays a handle\'s envelope on the named carrier and reports that admission\'s verdict, opening no handle', async () => {
    const runtime = await loadDeliveryRuntime();
    const delivery = openDelivery({ kind: 'admitted', durable: true, queuedAttempts: 1 });
    facade.behavior.typedSend.mockResolvedValue(delivery.handle);
    await runtime.connect(connection);
    await runtime.sendMessage({ ...send, carrier: 'rtc' });
    facade.behavior.replayCapturedMessage.mockResolvedValueOnce({ kind: 'duplicate' });
    facade.behavior.replayCapturedMessage.mockResolvedValueOnce({ kind: 'unroutable', reason: 'no-route', detail: 'no WS route' });

    const replay = { connection: 'aliceAlm', timeoutMs: 100, replayOnCarrier: { handleId: 'h-1', carrier: 'ws' } };
    expect(await runtime.sendMessage(replay)).toEqual({
        handleId: 'h-1',
        msgId: delivery.msgId,
        carrier: 'ws',
        verdict: 'duplicate',
        reason: undefined
    });
    expect(await runtime.sendMessage(replay)).toMatchObject({ verdict: 'unroutable', reason: 'no WS route' });
    expect(facade.behavior.replayCapturedMessage).toHaveBeenCalledWith({ msgId: delivery.msgId, carrier: 'ws' });
    expect(facade.records.typedSends).toHaveLength(1);
    await expect(runtime.sendMessage({ ...replay, replayOnCarrier: { handleId: 'h-unknown', carrier: 'ws' } }))
        .rejects.toThrow('messages.send.replayOnCarrier names no retained handle h-unknown.');
    await expect(runtime.sendMessage({ ...replay, replayOnCarrier: { handleId: 'h-1', carrier: 'quic' } }))
        .rejects.toThrow('messages.send.replayOnCarrier must name a handleId and a ws or rtc carrier.');
    await expect(runtime.sendMessage({ ...replay, carrier: 'ws', payload: { n: 2 } }))
        .rejects.toThrow('messages.send names carrier, payload beside replayOnCarrier; a replay names only the handle and its carrier.');
});

const rawControl = {
    carrier: 'rtc' as const,
    typeId: 'al.control.ack.v1',
    msgId: 'control-1',
    ackedMsgId: 'request-1',
    toPeerId: 'bob-session'
};
const admittedVerdict = { kind: 'admitted', durable: true, queuedAttempts: 1 } as const;

it('acknowledges a retained received message under that message\'s trace', async () => {
    const { runtime, receive } = await loadReceivingRuntime();
    receive(withTrace(toInboundRequest('request-1', vi.fn()), 'trace-acked-received'));
    facade.behavior.submitRawControl.mockResolvedValueOnce({ msgId: 'control-1', verdict: admittedVerdict });

    expect(await runtime.submitControl(rawControl)).toEqual({
        msgId: 'control-1',
        typeId: 'al.control.ack.v1',
        carrier: 'rtc',
        verdict: 'admitted',
        reason: undefined,
        traceId: 'trace-acked-received'
    });
    expect(facade.behavior.submitRawControl).toHaveBeenCalledWith(rawControl, 'trace-acked-received');
});

it('acknowledges a message this page sent under the trace of its delivery handle', async () => {
    const runtime = await loadDeliveryRuntime();
    const delivery = openDelivery({ kind: 'admitted', durable: true, queuedAttempts: 1 });
    facade.behavior.submitRawControl.mockResolvedValueOnce({ msgId: 'control-1', verdict: admittedVerdict });

    const result = await runtime.submitControl({ ...rawControl, ackedMsgId: delivery.msgId });

    expect(result).toMatchObject({ verdict: 'admitted', traceId: 'trace-browser-runtime-facade-test-double' });
    expect(facade.behavior.submitRawControl).toHaveBeenCalledWith(
        { ...rawControl, ackedMsgId: delivery.msgId },
        'trace-browser-runtime-facade-test-double'
    );
});

it('refuses a raw control that acknowledges a message neither received nor sent by this page, admitting nothing', async () => {
    const { runtime, receive } = await loadReceivingRuntime();
    receive(toInboundRequest('request-held', vi.fn()));
    const admittedMsgIds: string[] = [];
    facade.behavior.submitRawControl.mockImplementation(async (control) => {
        admittedMsgIds.push(control.msgId);
        return { msgId: control.msgId, verdict: admittedVerdict };
    });

    expect(await runtime.submitControl({ ...rawControl, ackedMsgId: 'request-unknown' })).toEqual({
        msgId: 'control-1',
        typeId: 'al.control.ack.v1',
        carrier: 'rtc',
        verdict: 'refused',
        reason: 'acked-message-unknown',
        traceId: undefined
    });
    expect(admittedMsgIds).toEqual([]);
});

it('stamps an absolute floor as given and resolves aboveCurrentBy against the sender\'s current room version', async () => {
    const runtime = await loadDeliveryRuntime();
    facade.behavior.resolveRoomSendFence.mockReturnValue({ minSnapshotVersion: 12, rosterVersion: 3 });
    await runtime.connect(connection);
    const rtcSend = { ...send, carrier: 'rtc' };
    await runtime.sendMessage({ ...rtcSend, handleId: 'h-absolute', minSnapshotVersion: { absolute: 999_999 } });
    await runtime.sendMessage({ ...rtcSend, handleId: 'h-above', minSnapshotVersion: { aboveCurrentBy: 1 } });
    await runtime.sendMessage({ ...rtcSend, handleId: 'h-default' });

    expect(facade.records.typedSends.map(([, options]) => options?.minSnapshotVersion)).toEqual([999_999, 13, undefined]);
    expect(facade.behavior.resolveRoomSendFence).toHaveBeenCalledWith(
        expect.objectContaining({ applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' })
    );
    facade.behavior.resolveRoomSendFence.mockReturnValue({ minSnapshotVersion: undefined, rosterVersion: undefined });
    await expect(runtime.sendMessage({ ...rtcSend, handleId: 'h-uncached', minSnapshotVersion: { aboveCurrentBy: 1 } }))
        .rejects.toThrow('messages.send.minSnapshotVersion.aboveCurrentBy needs the sender\'s room snapshot version; room-1 has none cached.');
    expect(events.some((event) => JSON.stringify(event).includes('h-uncached')), 'a refused floor leaves no send_started').toBe(false);
    await expect(runtime.sendMessage({ ...rtcSend, handleId: 'h-both', minSnapshotVersion: { absolute: 1, aboveCurrentBy: 1 } }))
        .rejects.toThrow('messages.send.minSnapshotVersion must name exactly one of absolute or aboveCurrentBy, as a positive integer.');
    expect(facade.records.typedSends).toHaveLength(3);
    const replay = { connection: 'aliceAlm', timeoutMs: 100, replayOnCarrier: { handleId: 'h-above', carrier: 'ws' } };
    await expect(runtime.sendMessage({ ...replay, minSnapshotVersion: { absolute: 1 } }))
        .rejects.toThrow('messages.send names minSnapshotVersion beside replayOnCarrier; a replay names only the handle and its carrier.');
});

it('passes a stated QoS request to the typed send as given, and none without one', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    const rtcSend = { ...send, carrier: 'rtc', ack: 'receiver' };
    await runtime.sendMessage({ ...rtcSend, handleId: 'h-hop', qos: { ack: { algo: 'hop' } } });
    await runtime.sendMessage({ ...rtcSend, handleId: 'h-default' });

    expect(facade.records.typedSends.map(([, options]) => [options?.ack, options?.qos])).toEqual([
        ['receiver', { ack: { algo: 'hop' } }],
        ['receiver', undefined]
    ]);
    await expect(runtime.sendMessage({ ...rtcSend, handleId: 'h-bad', qos: { ack: { algo: 'everyone' } } }))
        .rejects.toThrow('messages.send.qos must name exactly ack, with an algo of none, hop, subtree or receiver.');
    expect(facade.records.typedSends).toHaveLength(2);
    const replay = { connection: 'aliceAlm', timeoutMs: 100, replayOnCarrier: { handleId: 'h-hop', carrier: 'ws' } };
    await expect(runtime.sendMessage({ ...replay, qos: { ack: { algo: 'hop' } } }))
        .rejects.toThrow('messages.send names qos beside replayOnCarrier; a replay names only the handle and its carrier.');
});

it('merges a stated repair budget into the typed send\'s QoS beside a stated ack, and states no QoS without either', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    const rtcSend = { ...send, carrier: 'rtc', ack: 'receiver' };
    await runtime.sendMessage({ ...rtcSend, handleId: 'h-both', maxRepairs: 1, qos: { ack: { algo: 'receiver' } } });
    await runtime.sendMessage({ ...rtcSend, handleId: 'h-budget', maxRepairs: 1 });
    await runtime.sendMessage({ ...rtcSend, handleId: 'h-neither' });

    const repair = { algo: 'retransmit', opts: { maxRepairs: 1 } };
    expect(facade.records.typedSends.map(([, options]) => options?.qos)).toEqual([
        { ack: { algo: 'receiver' }, repair },
        { repair },
        undefined
    ]);
    expect(facade.records.typedSends[2][1]).not.toHaveProperty('qos');
});

it('requests latest-wins for a stated supersedence key in the one QoS, beside a stated ack and repair budget', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    const rtcSend = { ...send, carrier: 'rtc', ack: 'receiver' };
    await runtime.sendMessage({ ...rtcSend, handleId: 'h-key', supersedenceKey: 'cursor' });
    await runtime.sendMessage({
        ...rtcSend,
        handleId: 'h-all',
        supersedenceKey: 'cursor',
        maxRepairs: 1,
        qos: { ack: { algo: 'receiver' } }
    });
    await runtime.sendMessage({ ...rtcSend, handleId: 'h-none', maxRepairs: 1 });

    const supersedence = { algo: 'latest-wins', opts: { supersedenceKey: 'cursor' } };
    const repair = { algo: 'retransmit', opts: { maxRepairs: 1 } };
    expect(facade.records.typedSends.map(([, options]) => options?.qos)).toEqual([
        { supersedence },
        { ack: { algo: 'receiver' }, repair, supersedence },
        { repair }
    ]);
    expect(facade.records.typedSends[2][1]?.qos).not.toHaveProperty('supersedence');
});

it('passes an exclusive claim on a named resource to the typed send as given, and neither without one', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    await runtime.sendMessage({ ...send, handleId: 'h-claim', ownership: 'exclusive', resourceId: 'pickup-7' });
    await runtime.sendMessage({ ...send, handleId: 'h-shared' });

    expect(facade.records.typedSends.map(([, options]) => [options?.ownership, options?.resourceId])).toEqual([
        ['exclusive', 'pickup-7'],
        [undefined, undefined]
    ]);
    await expect(runtime.sendMessage({ ...send, handleId: 'h-queue', ownership: 'queue' }))
        .rejects.toThrow('messages.send.ownership must be shared or exclusive.');
    expect(facade.records.typedSends).toHaveLength(2);
    const replay = { connection: 'aliceAlm', timeoutMs: 100, replayOnCarrier: { handleId: 'h-claim', carrier: 'ws' } };
    await expect(runtime.sendMessage({ ...replay, ownership: 'exclusive', resourceId: 'pickup-7' }))
        .rejects.toThrow(
            'messages.send names ownership, resourceId beside replayOnCarrier; a replay names only the handle and its carrier.'
        );
});

it('addresses a lane role through the page: the server by its peer id, the receiver as the room\'s one other session', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    facade.behavior.serverPeerId.mockReturnValue('server-peer');
    facade.behavior.getRoomSessions.mockReturnValue([
        toRoomRosterSession(facade.session.sessionId),
        toRoomRosterSession('bob-session')
    ]);

    await runtime.sendMessage({ ...send, handleId: 'h-server', toPeer: 'server' });
    await runtime.sendMessage({
        ...send,
        carrier: 'rtc',
        handleId: 'h-receiver',
        toPeer: 'receiver'
    });
    await runtime.sendMessage({ ...send, handleId: 'h-room' });

    expect(facade.records.typedSends.map(([, options]) => options?.peerId))
        .toEqual(['server-peer', 'bob-session', undefined]);
    // A product names one peer as a command (D53); the purpose fills only what the recipe leaves out.
    expect(facade.records.typedChannelOpens.slice(-3).map((definition) => definition.purpose))
        .toEqual(['command', 'command', 'notification']);
});

it('fails a lane role the page cannot resolve with its own failure, before any handle opens', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    facade.behavior.getRoomSessions.mockReturnValue([
        toRoomRosterSession('bob-session'),
        toRoomRosterSession('carol-session')
    ]);
    const prefix = BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES.peerUnresolved;

    await expect(runtime.sendMessage({ ...send, handleId: 'h-server', toPeer: 'server' }))
        .rejects.toThrow(
            `${prefix}: messages.send.toPeer server names no peer: the WS server named no peer id.`
        );
    await expect(runtime.sendMessage({ ...send, handleId: 'h-receiver', toPeer: 'receiver' }))
        .rejects.toThrow(
            `${prefix}: messages.send.toPeer receiver names no peer: the room holds 0 other live sessions of another ` +
                'principal, not exactly one.'
        );
    await expect(runtime.sendMessage({ ...send, handleId: 'h-role', toPeer: 'recipient-b' }))
        .rejects.toThrow('messages.send.toPeer must be server or receiver.');
    const replay = {
        connection: 'aliceAlm',
        timeoutMs: 100,
        replayOnCarrier: { handleId: 'h-server', carrier: 'ws' }
    };
    await expect(runtime.sendMessage({ ...replay, toPeer: 'receiver' }))
        .rejects.toThrow(
            'messages.send names toPeer beside replayOnCarrier; a replay names only the handle and its carrier.'
        );
    expect(facade.records.typedSends).toEqual([]);
    expect(events.some((event) => JSON.stringify(event).includes('h-receiver')), 'no send_started')
        .toBe(false);
});

it('passes a principal audience as given and a fixed audience by its role, resolved by principal through the page', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    facade.behavior.getRoomSessions.mockReturnValue([
        toRoomRosterSession(facade.session.sessionId, { principalId: facade.session.clientId }),
        toRoomRosterSession('sibling-session', { principalId: facade.session.clientId }),
        toRoomRosterSession('bob-session', { principalId: 'bob' })
    ]);

    await runtime.sendMessage({ ...send, handleId: 'h-principal', scope: 'principal', principalId: 'client-1' });
    await runtime.sendMessage({ ...send, carrier: 'rtc', handleId: 'h-list', recipientPeers: ['receiver'] });
    await runtime.sendMessage({ ...send, carrier: 'rtc', handleId: 'h-principals', recipientPrincipalIds: ['bob'] });
    await runtime.sendMessage({ ...send, handleId: 'h-world', scope: 'world' });

    expect(facade.records.typedSends.map(([, options]) => [options?.scope, options?.principalId, options?.recipientPeerIds]))
        .toEqual([
            ['principal', 'client-1', undefined],
            [undefined, undefined, ['bob-session']],
            [undefined, undefined, ['bob-session']],
            ['world', undefined, undefined]
        ]);
    expect(facade.records.typedChannelOpens.slice(-4).map((definition) => definition.purpose))
        .toEqual(['notification', 'notification', 'notification', 'notification']);
});

it('fails a fixed audience or a scope the page cannot send with its own failure, before any handle opens', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    facade.behavior.getRoomSessions.mockReturnValue([
        toRoomRosterSession('bob-session', { principalId: 'bob' }),
        toRoomRosterSession('carol-session', { principalId: 'carol' })
    ]);
    const prefix = BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES.peerUnresolved;

    await expect(runtime.sendMessage({ ...send, handleId: 'h-list', recipientPeers: ['receiver'] }))
        .rejects.toThrow(
            `${prefix}: messages.send.recipientPeers receiver names no peer: the room holds 2 other live sessions of ` +
                'another principal, not exactly one, and the room names no leader.'
        );
    await expect(runtime.sendMessage({ ...send, handleId: 'h-role', recipientPeers: ['sibling'] }))
        .rejects.toThrow('messages.send.recipientPeers must list receiver or recipient-b, each once.');
    await expect(runtime.sendMessage({ ...send, handleId: 'h-twice', recipientPeers: ['receiver', 'receiver'] }))
        .rejects.toThrow('messages.send.recipientPeers must list receiver or recipient-b, each once.');
    await expect(runtime.sendMessage({ ...send, handleId: 'h-principals', recipientPrincipalIds: ['bob', 'bob'] }))
        .rejects.toThrow('messages.send.recipientPrincipalIds must list 1–256 distinct principal ids.');
    const tooMany = Array.from({ length: 257 }, (_, index) => `principal-${index}`);
    await expect(runtime.sendMessage({ ...send, handleId: 'h-many', recipientPrincipalIds: tooMany }))
        .rejects.toThrow('messages.send.recipientPrincipalIds must list 1–256 distinct principal ids.');
    await expect(runtime.sendMessage({ ...send, handleId: 'h-two', toPeer: 'receiver', recipientPrincipalIds: ['bob'] }))
        .rejects.toThrow(
            'messages.send names toPeer and recipientPrincipalIds; a send names at most one of toPeer, recipientPeers, ' +
                'exceptPeers, recipientPrincipalIds and scope \'principal\'.'
        );
    await expect(runtime.sendMessage({ ...send, handleId: 'h-all', scope: 'all' }))
        .rejects.toThrow('messages.send.scope must be room, world, or principal.');
    const replay = { connection: 'aliceAlm', timeoutMs: 100, replayOnCarrier: { handleId: 'h-list', carrier: 'ws' } };
    await expect(runtime.sendMessage({ ...replay, principalId: 'client-1' }))
        .rejects.toThrow(
            'messages.send names principalId beside replayOnCarrier; a replay names only the handle and its carrier.'
        );
    expect(facade.records.typedSends).toEqual([]);
});

it('passes an except-list by its role as the sessions the send skips, and toPeer receiver as the one session of another principal beside a sibling', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    facade.behavior.getRoomSessions.mockReturnValue([
        toRoomRosterSession(facade.session.sessionId, { principalId: facade.session.clientId }),
        toRoomRosterSession('sibling-session', { principalId: facade.session.clientId }),
        toRoomRosterSession('bob-session', { principalId: 'bob' })
    ]);

    await runtime.sendMessage({ ...send, handleId: 'h-except', exceptPeers: ['receiver'] });
    await runtime.sendMessage({ ...send, handleId: 'h-room' });
    await runtime.sendMessage({ ...send, handleId: 'h-receiver', toPeer: 'receiver' });

    const [except, room, receiver] = facade.records.typedSends.map(([, options]) => options);
    expect(except).toMatchObject({ exceptPeerIds: ['bob-session'] });
    expect(except).not.toHaveProperty('peerId');
    expect(except).not.toHaveProperty('recipientPeerIds');
    expect(room).not.toHaveProperty('exceptPeerIds');
    expect(receiver?.peerId).toBe('bob-session');
});

it('sends toPeer receiver to the room\'s leader session in a room of two sessions of other principals', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    facade.behavior.getRoomSessions.mockReturnValue([
        toRoomRosterSession(facade.session.sessionId, { principalId: facade.session.clientId }),
        toRoomRosterSession('bob-session', { principalId: 'bob' }),
        toRoomRosterSession('carol-session', { principalId: 'carol' })
    ]);
    facade.behavior.getRoomLeaderSessionId.mockReturnValue('carol-session');

    await runtime.sendMessage({ ...send, handleId: 'h-leader-receiver', toPeer: 'receiver' });

    expect(facade.records.typedSends.map(([, options]) => options?.peerId)).toEqual(['carol-session']);
});

it('decodes an except-list by its role, and refuses one that names no role once or sits beside another audience', async () => {
    expect(decodeBlackBoxRallarMessageSendInput({ ...send, exceptPeers: ['receiver'] }).right)
        .toMatchObject({ exceptPeers: ['receiver'] });
    expect(decodeBlackBoxRallarMessageSendInput(send).right).toHaveProperty('exceptPeers', undefined);
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    facade.behavior.getRoomSessions.mockReturnValue([
        toRoomRosterSession('bob-session', { principalId: 'bob' }),
        toRoomRosterSession('carol-session', { principalId: 'carol' })
    ]);
    const roleRule = 'messages.send.exceptPeers must list receiver or recipient-b, each once.';

    for (const exceptPeers of [['sibling'], [], ['receiver', 'receiver']]) {
        await expect(runtime.sendMessage({ ...send, handleId: 'h-role', exceptPeers })).rejects.toThrow(roleRule);
    }
    await expect(runtime.sendMessage({ ...send, handleId: 'h-two', toPeer: 'receiver', exceptPeers: ['receiver'] }))
        .rejects.toThrow(
            'messages.send names toPeer and exceptPeers; a send names at most one of toPeer, recipientPeers, ' +
                'exceptPeers, recipientPrincipalIds and scope \'principal\'.'
        );
    await expect(runtime.sendMessage({ ...send, handleId: 'h-except', exceptPeers: ['receiver'] }))
        .rejects.toThrow(
            `${BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES.peerUnresolved}: messages.send.exceptPeers receiver ` +
                'names no peer: the room holds 2 other live sessions of another principal, not exactly one, and the ' +
                'room names no leader.'
        );
    const replay = { connection: 'aliceAlm', timeoutMs: 100, replayOnCarrier: { handleId: 'h-except', carrier: 'ws' } };
    await expect(runtime.sendMessage({ ...replay, exceptPeers: ['receiver'] }))
        .rejects.toThrow(
            'messages.send names exceptPeers beside replayOnCarrier; a replay names only the handle and its carrier.'
        );
    expect(facade.records.typedSends).toEqual([]);
    expect(events.some((event) => JSON.stringify(event).includes('h-except')), 'no send_started').toBe(false);
});

it('lists recipient-b by its role as the one other session of another principal that is not the room\'s leader, and the receiver as the leader', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    facade.behavior.getRoomSessions.mockReturnValue([
        toRoomRosterSession(facade.session.sessionId, { principalId: facade.session.clientId }),
        toRoomRosterSession('bob-session', { principalId: 'bob' }),
        toRoomRosterSession('carol-session', { principalId: 'carol' })
    ]);
    facade.behavior.getRoomLeaderSessionId.mockReturnValue('bob-session');

    await runtime.sendMessage({ ...send, handleId: 'h-beside-leader', recipientPeers: ['recipient-b'], ack: 'group-leader' });

    expect(facade.records.typedSends.map(([, options]) => [options?.ack, options?.recipientPeerIds]))
        .toEqual([['group-leader', ['carol-session']]]);
    // The receiver is the leader there, so the same room lists it beside recipient-b.
    await runtime.sendMessage({ ...send, handleId: 'h-leader', recipientPeers: ['receiver'] });
    expect(facade.records.typedSends.at(-1)?.[1]?.recipientPeerIds).toEqual(['bob-session']);
    facade.behavior.getRoomLeaderSessionId.mockReturnValue(undefined);
    await expect(runtime.sendMessage({ ...send, handleId: 'h-no-leader', recipientPeers: ['recipient-b'] }))
        .rejects.toThrow(
            `${BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES.peerUnresolved}: messages.send.recipientPeers recipient-b ` +
                'names no peer: the room holds 2 other live sessions of another principal beside its leader, not exactly one.'
        );
});

it('lists two roles as two sessions in role order, and refuses two roles that name one session before any handle opens', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    const own = toRoomRosterSession(facade.session.sessionId, { principalId: facade.session.clientId });
    facade.behavior.getRoomSessions.mockReturnValue([
        own,
        toRoomRosterSession('bob-session', { principalId: 'bob' }),
        toRoomRosterSession('carol-session', { principalId: 'carol' })
    ]);
    facade.behavior.getRoomLeaderSessionId.mockReturnValue('bob-session');

    await runtime.sendMessage({ ...send, handleId: 'h-both', recipientPeers: ['recipient-b', 'receiver'] });
    expect(facade.records.typedSends.at(-1)?.[1]?.recipientPeerIds).toEqual(['carol-session', 'bob-session']);

    // With one other session it is the receiver and, the leader being none of the room, the one beside it too.
    facade.behavior.getRoomSessions.mockReturnValue([own, toRoomRosterSession('bob-session', { principalId: 'bob' })]);
    facade.behavior.getRoomLeaderSessionId.mockReturnValue(undefined);
    const sent = facade.records.typedSends.length;
    await expect(runtime.sendMessage({ ...send, handleId: 'h-one', recipientPeers: ['receiver', 'recipient-b'] }))
        .rejects.toThrow(
            `${BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES.peerUnresolved}: messages.send.recipientPeers receiver ` +
                'and recipient-b name one session: bob-session.'
        );
    expect(facade.records.typedSends).toHaveLength(sent);
});

it('projects a group-leader room send on rtc, refused no-leader by the injected middleware double, as rejected with no carrier attempt', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    const fixture = createBrowserMessageSenderFixture(64, facade.deliveries);
    vi.mocked(fixture.middleware.middleware.rtcRxStreamer.enqueueOutboxIfAbsent).mockImplementation(async (message) => ({
        message,
        entries: [],
        trackedReceiptAlgo: 'none',
        verdict: { kind: 'refused', reason: 'no-leader', detail: 'The room has no active director.' }
    }));
    facade.behavior.typedSend.mockImplementation(async (payload, options) =>
        await fixture.sender.sendTyped({ ...options, typeId: 'alm.conformance', topicId: 'room.alm-conformance', payload }, undefined)
    );

    await runtime.sendMessage({ ...send, carrier: 'rtc', handleId: 'h-leader', ack: 'group-leader' });

    expect(await runtime.observeDelivery({ connection: 'aliceAlm', handleId: 'h-leader', state: ['rejected'], timeoutMs: 100 }))
        .toMatchObject({
            state: 'rejected',
            failure: { kind: 'refused', reason: 'no-leader' },
            attempts: 0,
            attemptCarriers: [],
            carrierFallback: undefined
        });
});

it('projects a world send on rtc, refused unsupported by the injected middleware double, as rejected with no carrier attempt', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    const fixture = createBrowserMessageSenderFixture(64, facade.deliveries);
    vi.mocked(fixture.middleware.middleware.rtcRxStreamer.enqueueOutboxIfAbsent).mockImplementation(async (message) => ({
        message,
        entries: [],
        trackedReceiptAlgo: 'none',
        verdict: { kind: 'refused', reason: 'unsupported', detail: 'RTC carries room audiences only.' }
    }));
    facade.behavior.typedSend.mockImplementation(async (payload, options) =>
        await fixture.sender.sendTyped({ ...options, typeId: 'alm.conformance', topicId: 'app.alm-conformance.world', payload }, undefined)
    );

    await runtime.sendMessage({ ...send, carrier: 'rtc', handleId: 'h-world', scope: 'world' });

    expect(await runtime.observeDelivery({ connection: 'aliceAlm', handleId: 'h-world', state: ['rejected'], timeoutMs: 100 }))
        .toMatchObject({
            state: 'rejected',
            failure: { kind: 'refused', reason: 'unsupported' },
            attempts: 0,
            attemptCarriers: [],
            carrierFallback: undefined
        });
});

it('projects the hand-over to the fallback carrier on every ledger view (D56)', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    const { msgId } = requireMessageSendHandle(await runtime.sendMessage(send));
    facade.deliveries.record({
        kind: 'carrier-fallback',
        msgId,
        carrier: 'rtc',
        to: 'ws',
        reason: 'not-ready',
        atMs: 5,
        detail: 'three consecutive not-ready attempts',
        traceId: 'trace-delivery'
    });

    const handle = { connection: 'aliceAlm', handleId: 'h-1' };
    // The admitted handle is not terminal, so the observe asks for its current state and never waits out the timer.
    const views = [
        await runtime.observeDelivery({ ...handle, state: ['accepted', 'queued'], timeoutMs: 100 }),
        await runtime.readReceipts(handle),
        await runtime.cancelDelivery(handle)
    ];
    for (const observation of views) {
        expect(observation.carrierFallback)
            .toEqual({
                from: 'rtc',
                to: 'ws',
                reason: 'not-ready',
                atMs: 5,
                detail: 'three consecutive not-ready attempts'
            });
    }
});

it('decodes a declared send durability and refuses an unknown one', () => {
    const send = {
        kind: 'messages.send',
        timeoutMs: 1_000,
        connection: 'sender',
        carrier: 'ws',
        typeId: 'alm.conformance',
        handleId: 'handle-1',
        payload: { n: 1 }
    };

    expect(decodeBlackBoxRallarMessageSendInput({ ...send, durability: 'local-outbox' }).right)
        .toMatchObject({ durability: 'local-outbox' });
    expect(decodeBlackBoxRallarMessageSendInput({ ...send, durability: 'local-checkpoint' }).right)
        .toMatchObject({ durability: 'local-checkpoint' });
    expect(decodeBlackBoxRallarMessageSendInput(send).right).toMatchObject({
        durability: undefined
    });
    expect(decodeBlackBoxRallarMessageSendInput({ ...send, durability: 'forever' }).left)
        .toEqual({
            message: 'messages.send.durability must be volatile, local-checkpoint, local-outbox or local-inbox.'
        });
});

it('decodes a stated repair budget, and none without one', () => {
    const send = {
        kind: 'messages.send',
        timeoutMs: 1_000,
        connection: 'sender',
        carrier: 'rtc',
        typeId: 'alm.conformance',
        handleId: 'handle-1',
        payload: { n: 1 }
    };

    expect(decodeBlackBoxRallarMessageSendInput({ ...send, maxRepairs: 1 }).right).toMatchObject({ maxRepairs: 1 });
    expect(decodeBlackBoxRallarMessageSendInput(send).right).toHaveProperty('maxRepairs', undefined);
    expect(
        decodeBlackBoxRallarMessageSendInput({
            connection: 'sender',
            timeoutMs: 1_000,
            maxRepairs: 1,
            replayOnCarrier: { handleId: 'handle-1', carrier: 'ws' }
        }).left
    ).toEqual({
        message: 'messages.send names maxRepairs beside replayOnCarrier; a replay names only the handle and its carrier.'
    });
});

it('decodes a stated supersedence key, and none without one', () => {
    const send = {
        kind: 'messages.send',
        timeoutMs: 1_000,
        connection: 'sender',
        carrier: 'rtc',
        typeId: 'alm.conformance',
        handleId: 'handle-1',
        payload: { n: 1 }
    };

    expect(decodeBlackBoxRallarMessageSendInput({ ...send, supersedenceKey: 'cursor' }).right)
        .toMatchObject({ supersedenceKey: 'cursor' });
    expect(decodeBlackBoxRallarMessageSendInput(send).right).toHaveProperty('supersedenceKey', undefined);
    expect(
        decodeBlackBoxRallarMessageSendInput({
            connection: 'sender',
            timeoutMs: 1_000,
            supersedenceKey: 'cursor',
            replayOnCarrier: { handleId: 'handle-1', carrier: 'ws' }
        }).left
    ).toEqual({
        message: 'messages.send names supersedenceKey beside replayOnCarrier; a replay names only the handle and its carrier.'
    });
});

it('projects a non-durable admission as accepted without calling it enqueued', async () => {
    const runtime = await loadDeliveryRuntime();
    const delivery = openDelivery({ kind: 'admitted', durable: false, queuedAttempts: 0 });
    facade.behavior.typedSend.mockResolvedValue(delivery.handle);
    await runtime.connect(connection);
    await runtime.sendMessage(send);

    expect(await runtime.readReceipts(query)).toMatchObject({ state: 'accepted', enqueued: false, backpressured: false });
});

it.each([
    { reason: 'rate-limited' as const, backpressured: true },
    { reason: 'circuit-open' as const, backpressured: true },
    { reason: 'no-route' as const, backpressured: false }
])('reads an unroutable $reason admission as backpressured=$backpressured', async ({ reason, backpressured }) => {
    const runtime = await loadDeliveryRuntime();
    const detail = `${reason} at the ws carrier`;
    facade.behavior.typedSend.mockImplementation(async () => {
        const handle = openFacadeDelivery('ws', { kind: 'unroutable', reason, detail });
        facade.deliveries.record({
            kind: 'attempts-exhausted',
            msgId: handle.msgId,
            carrier: 'ws',
            atMs: Date.now(),
            reason,
            detail,
            traceId: 'trace-delivery'
        });
        return handle;
    });
    await runtime.connect(connection);
    await runtime.sendMessage(send);

    expect(await runtime.readReceipts(query)).toMatchObject({
        state: 'failed',
        backpressured,
        enqueued: false,
        failure: { kind: 'unroutable', reason }
    });
});

it('reads a handle the session registry dropped after terminal retention as unobservable', async () => {
    vi.setSystemTime(1_000);
    const runtime = await loadDeliveryRuntime();
    sendThroughProductionSender(8);
    await runtime.connect(connection);
    expect(await runtime.sendMessage({ ...send, handleId: 'h-old', payload: { text: 'too large' } })).toMatchObject({ status: 'rejected' });
    expect(await runtime.readReceipts({ ...query, handleId: 'h-old' })).toMatchObject({ state: 'rejected', reason: 'Payload exceeds 8 bytes.' });

    vi.setSystemTime(1_000 + BROWSER_DELIVERY_RETENTION.retainTerminalMs + 1);
    await runtime.sendMessage({ ...send, handleId: 'h-new', payload: true });

    expect(await readEveryLedgerView(runtime, 'h-old')).toEqual(Array(3).fill({ handleId: 'h-old', ...unknownObservation }));
    expect(await runtime.readReceipts({ ...query, handleId: 'h-new' })).toMatchObject({ state: 'queued' });
});

it('reads a live handle the session registry evicted past its entry bound as unobservable', async () => {
    const runtime = await loadDeliveryRuntime();
    sendThroughProductionSender(64);
    await runtime.connect(connection);
    await runtime.sendMessage({ ...send, handleId: 'h-first', payload: true });
    await sendPastTheEntryBound(runtime);

    expect(await readEveryLedgerView(runtime, 'h-first')).toEqual(Array(3).fill({ handleId: 'h-first', ...unknownObservation }));
    expect(await runtime.readReceipts({ ...query, handleId: `h-${BROWSER_DELIVERY_RETENTION.maxEntries - 1}` })).toMatchObject({ state: 'queued' });
});

it('reads a handle the session registry evicted while an observe waited on it as unobservable', async () => {
    const runtime = await loadDeliveryRuntime();
    sendThroughProductionSender(64);
    await runtime.connect(connection);
    await runtime.sendMessage({ ...send, handleId: 'h-first', payload: true });
    const observing = runtime.observeDelivery({ ...query, handleId: 'h-first', state: ['acknowledged'], timeoutMs: 1_000 });
    void observing.catch(() => {});
    onTestFinished(async () => {
        facade.deliveries.releaseAll();
        await Promise.allSettled([observing]);
    });
    await sendPastTheEntryBound(runtime);

    expect(await observing).toEqual({ handleId: 'h-first', ...unknownObservation });
});

it('waits the 5,000 ms default admission budget when a send names neither timeout nor deadline', async () => {
    vi.setSystemTime(1_000);
    const native = await loadDeliveryRuntime();
    const delivery = openDelivery({ kind: 'pending' });
    facade.behavior.typedSend.mockResolvedValue(delivery.handle);
    await native.connect(connection);
    vi.stubGlobal('window', { __blackBoxRallar: native });
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
        readSession: () => undefined,
        rallarRuntime: createSpaBrowserRallarRuntime(),
        now: Date.now
    });
    const { timeoutMs: _timeoutMs, ...unbounded } = send;
    let settled = false;
    const sending = runtime.run({ kind: 'messages.send', commandId: 'default-budget', ...unbounded, ttlMs: 60_000 });
    void sending.catch(() => {});
    onTestFinished(async () => {
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([sending]);
        }
    });
    void sending.then(() => {
        settled = true;
    }, () => {});

    await vi.advanceTimersByTimeAsync(4_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await sending).value).toMatchObject({ status: 'submitted', msgId: delivery.msgId });
});

it('clamps an already-elapsed command deadline to a zero admission wait', async () => {
    vi.setSystemTime(2_000);
    const native = await loadDeliveryRuntime();
    const delivery = openDelivery({ kind: 'pending' });
    facade.behavior.typedSend.mockResolvedValue(delivery.handle);
    await native.connect(connection);
    const pageInputs: (BlackBoxRallarMessageSendInput | BlackBoxRallarMessageReplayInput)[] = [];
    const recordingRuntime: BlackBoxRallarRuntime = {
        ...native,
        sendMessage: async (input) => {
            pageInputs.push(requireBlackBoxRallarInput(decodeBlackBoxRallarMessageSendInput(input)));
            return await native.sendMessage(input);
        }
    };
    vi.stubGlobal('window', { __blackBoxRallar: recordingRuntime });
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
        readSession: () => undefined,
        rallarRuntime: createSpaBrowserRallarRuntime(),
        now: Date.now
    });
    const sending = runtime.run({ kind: 'messages.send', commandId: 'elapsed', ...send, timeoutMs: 500, deadlineEpochMs: 1_500, ttlMs: 60_000 });
    void sending.catch(() => {});
    onTestFinished(async () => {
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([sending]);
        }
    });

    await vi.advanceTimersByTimeAsync(0);
    expect((await sending).value).toMatchObject({ status: 'submitted', msgId: delivery.msgId });
    expect(pageInputs).toEqual([expect.objectContaining({ timeoutMs: 0 })]);
});

it('carries the earlier absolute command deadline into a pending admission wait', async () => {
    vi.setSystemTime(1_000);
    const native = await loadDeliveryRuntime();
    const delivery = openDelivery({ kind: 'pending' });
    facade.behavior.typedSend.mockResolvedValue(delivery.handle);
    await native.connect(connection);
    vi.stubGlobal('window', { __blackBoxRallar: native });
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
        readSession: () => undefined,
        rallarRuntime: createSpaBrowserRallarRuntime(),
        now: Date.now
    });
    const sending = runtime.run({ kind: 'messages.send', commandId: 'bounded', ...send, timeoutMs: 500, deadlineEpochMs: 1_037, ttlMs: 60_000 });
    void sending.catch(() => {});
    onTestFinished(async () => {
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([sending]);
        }
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(37);
    const outcome = await sending;
    expect(outcome.value).toMatchObject({ status: 'submitted', msgId: delivery.msgId });
    expect(await native.readReceipts(query)).toMatchObject({ state: 'submitted', attempts: 0 });
});

it('reports a typed RTC rejection as a failed recipe command with its reason', async () => {
    const { runtime, native } = await connectRtcRecipeRuntime();
    const admission = deferRtcAdmission();
    const running = runtime.run({ kind: 'rtc.send', commandId: 'rejected-rtc', transport: 'messages.rtc', send: { payload: true } });
    void running.catch(() => {});
    onTestFinished(async () => {
        admission.resolve({ kind: 'failed', detail: 'Test cleanup' });
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([running]);
        }
    });
    await vi.advanceTimersByTimeAsync(0);
    admission.resolve({ kind: 'refused', reason: 'oversized', detail: 'Payload exceeds 8 bytes.' });
    const result = await running;
    expect(result.ok).toBe(false);
    expect(result.value).toMatchObject({ message: { state: 'rejected' }, sendObservation: { status: 'rejected', ok: false } });
    expect(result.error).toMatchObject({ code: 'RALLAR_BB_RTC_SEND_FAILED', message: expect.stringContaining('Payload exceeds 8 bytes.') });
});

it.each([
    { verdict: { kind: 'refused', reason: 'no-publish-grant', detail: 'No publish grant.' } as const, ok: true, state: 'rejected' },
    { verdict: admittedVerdict, ok: false, state: 'queued' }
])('makes a $state typed RTC handle the value of an rtc.send that observes rejected only when it is rejected', async ({ verdict, ok, state }) => {
    const { runtime, native } = await connectRtcRecipeRuntime();
    const admission = deferRtcAdmission();
    const running = runtime.run({ kind: 'rtc.send', commandId: 'observed-rtc', transport: 'messages.rtc', observe: 'rejected', send: { payload: true } });
    void running.catch(() => {});
    onTestFinished(async () => {
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([running]);
        }
    });
    await vi.advanceTimersByTimeAsync(0);
    admission.resolve(verdict);
    const result = await running;
    expect(result.ok).toBe(ok);
    expect(result.value).toMatchObject({ message: { state }, sendObservation: { status: state, ok } });
    if (ok) {
        expect(result.value).toMatchObject({ message: { failure: { kind: 'refused', reason: 'no-publish-grant' }, attempts: 0 } });
    }
    else {
        expect(result.error).toMatchObject({ code: 'RALLAR_BB_RTC_SEND_NOT_REJECTED', message: `RTC send observed ${state}, not rejected.` });
    }
});

it('keeps the authored bounded-rejection cancellation probe aligned with a real terminal handle', async () => {
    const native = await loadDeliveryRuntime();
    sendThroughProductionSender(8);
    await native.connect(connection);
    vi.stubGlobal('window', { __blackBoxRallar: native });
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({ readSession: () => undefined, rallarRuntime: createSpaBrowserRallarRuntime() });
    const scenario = createAlmConformanceRecipes({
        group: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' },
        carrier: 'ws',
        typeId: 'alm.conformance',
        senderConnection: 'aliceAlm',
        receiverConnection: 'receiver',
        deadlineMs: 18_000,
        laneFamilies: ['two-agent'],
        principalIdsByRole: {}
    })
        .find((entry) => entry.scenarioId === 'bounded-rejection');
    if (!scenario) {
        throw new Error('Expected the canonical bounded-rejection conformance recipe.');
    }
    const commands = scenario.sender.commands.filter((command) => ['messages.send', 'messages.observe', 'messages.cancel'].includes(command.kind));
    expect(new Set(commands.map((command) => command.commandId)).size).toBe(commands.length);
    for (const command of commands) {
        const result = await runtime.run(command);
        expect(result.ok, result.error?.message).toBe(true);
        if (command.kind === 'messages.observe') {
            expect(command.state).toEqual(['rejected']);
            expect(result.value).toMatchObject({ state: 'rejected' });
        }
    }
});

function deferRtcAdmission(): PromiseWithResolvers<ALDeliveryAdmissionVerdict> {
    const fixture = createBrowserMessageSenderFixture(64, facade.deliveries);
    const admission = Promise.withResolvers<ALDeliveryAdmissionVerdict>();
    onTestFinished(() => admission.resolve({ kind: 'failed', detail: 'Test cleanup' }));
    vi.mocked(fixture.middleware.middleware.rtcRxStreamer.enqueueOutboxIfAbsent).mockImplementation(async (message): Promise<ALOutboundEnqueueResult> => {
        const verdict = await admission.promise;
        return { message, verdict, entries: [], trackedReceiptAlgo: resolveALDeliveryReceiptAlgo(message) };
    });
    facade.behavior.rtcMessageSend.mockImplementation(async (request) => await fixture.sender.sendRtc(request, undefined));
    return admission;
}

async function connectRtcRecipeRuntime(): Promise<RtcRecipeRuntime> {
    const native = await loadDeliveryRuntime();
    await native.connect({ ...connection, rallar: { ...connection.rallar, transport: 'messages.rtc', typeId: 'alm.conformance' } });
    vi.stubGlobal('window', { __blackBoxRallar: native });
    return {
        native,
        runtime: createDefaultRallarBlackBoxBrowserTestRuntime({ readSession: () => undefined, rallarRuntime: createSpaBrowserRallarRuntime(), now: Date.now })
    };
}

it.each([
    { reason: 'rate-limited' as const, backpressured: true },
    { reason: 'circuit-open' as const, backpressured: true },
    { reason: 'no-route' as const, backpressured: false }
])('waits for delayed RTC $reason admission before evaluating loop backpressure', async ({ reason, backpressured }) => {
    const { runtime, native } = await connectRtcRecipeRuntime();
    const admission = deferRtcAdmission();
    let settled = false;
    const running = runtime.run({
        kind: 'loop',
        commandId: 'admission-loop',
        count: 1,
        continueOnFailure: true,
        thresholds: { failOnBackpressure: true },
        commands: [{ kind: 'rtc.send', commandId: 'admission-send', transport: 'messages.rtc', send: { payload: true } }]
    });
    void running.catch(() => {});
    onTestFinished(async () => {
        admission.resolve({ kind: 'failed', detail: 'Test cleanup' });
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([running]);
        }
    });
    void running.then(() => {
        settled = true;
    }, () => {});
    await vi.advanceTimersByTimeAsync(20);
    expect(settled).toBe(false);
    admission.resolve({ kind: 'unroutable', reason, detail: reason });
    const result = await running;
    expect(result.value).toMatchObject({ sends: { backpressureCount: backpressured ? 1 : 0 } });
    expect(result.value).toMatchObject({ thresholdFailures: backpressured ? [expect.objectContaining({ category: 'backpressure' })] : undefined });
});

it.each([
    { reason: 'rate-limited' as const, backpressured: true },
    { reason: 'circuit-open' as const, backpressured: true },
    { reason: 'no-route' as const, backpressured: false }
])('waits for delayed RTC $reason admission before evaluating stream backpressure', async ({ reason, backpressured }) => {
    const { runtime, native } = await connectRtcRecipeRuntime();
    const admission = deferRtcAdmission();
    const running = runtime.run({
        kind: 'rtc.stream',
        commandId: 'admission-stream',
        transport: 'messages.rtc',
        count: 1,
        intervalMs: 1,
        continueOnSendFailure: true,
        thresholds: { maxBackpressureCount: 0 },
        send: { payload: true }
    });
    void running.catch(() => {});
    onTestFinished(async () => {
        admission.resolve({ kind: 'failed', detail: 'Test cleanup' });
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([running]);
        }
    });
    await vi.advanceTimersByTimeAsync(20);
    admission.resolve({ kind: 'unroutable', reason, detail: reason });
    const result = await running;
    expect(result.ok).toBe(!backpressured);
    expect(result.value).toMatchObject({
        backpressureCount: backpressured ? 1 : 0,
        observations: [{ status: 'failed', backpressured, queued: false, enqueued: false }]
    });
});

it.each(['rtc.send', 'rtc.stream'] as const)('projects delayed durable admission through %s without waiting for delivery', async (kind) => {
    const { runtime, native } = await connectRtcRecipeRuntime();
    const admission = deferRtcAdmission();
    const running = runtime.run({ kind, commandId: 'durable', transport: 'messages.rtc', count: 1, intervalMs: 1, send: { payload: true } });
    void running.catch(() => {});
    onTestFinished(async () => {
        admission.resolve({ kind: 'failed', detail: 'Test cleanup' });
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([running]);
        }
    });
    await vi.advanceTimersByTimeAsync(20);
    admission.resolve({ kind: 'admitted', durable: true, queuedAttempts: 1 });
    const result = await running;
    expect(result.ok).toBe(true);
    expect(result.value).toMatchObject(
        kind === 'rtc.send'
            ? { sendObservation: { status: 'queued', queued: true, enqueued: true, backpressured: false } }
            : { observations: [{ status: 'queued', queued: true, enqueued: true, backpressured: false }] }
    );
});

it.each(['messages.rtc', undefined] as const)('bounds a pending RTC admission with the earlier deadline for transport %s', async (transport) => {
    vi.setSystemTime(1_000);
    const { runtime, native } = await connectRtcRecipeRuntime();
    const admission = deferRtcAdmission();
    let settled = false;
    const running = runtime.run({
        kind: 'rtc.send',
        commandId: 'bounded-rtc',
        transport,
        timeoutMs: 500,
        deadlineEpochMs: 1_037,
        send: { payload: true, ttlMs: 60_000 }
    });
    void running.catch(() => {});
    onTestFinished(async () => {
        admission.resolve({ kind: 'failed', detail: 'Test cleanup' });
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([running]);
        }
    });
    void running.then(() => {
        settled = true;
    }, () => {});
    await vi.advanceTimersByTimeAsync(36);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
    expect((await running).value).toMatchObject({ sendObservation: { status: 'submitted', enqueued: false } });
});

it('uses the default 5,000 ms RTC admission budget and clears the wait when the runtime closes', async () => {
    const { native } = await connectRtcRecipeRuntime();
    const admission = deferRtcAdmission();
    let settled = false;
    const running = native.send({ payload: true, ttlMs: 60_000 });
    void running.catch(() => {});
    onTestFinished(async () => {
        admission.resolve({ kind: 'failed', detail: 'Test cleanup' });
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([running]);
        }
    });
    void running.then(() => {
        settled = true;
    }, () => {
        settled = true;
    });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(settled).toBe(false);
    const closed = expect(running).rejects.toThrow('Rallar send completed after the runtime closed.');
    await native.close();
    await closed;
    expect(vi.getTimerCount()).toBe(0);
});

it.each(['rtc.send', 'rtc.stream'] as const)('clamps an elapsed %s deadline instead of waiting for admission', async (kind) => {
    vi.setSystemTime(2_000);
    const { runtime, native } = await connectRtcRecipeRuntime();
    const admission = deferRtcAdmission();
    const running = runtime.run({
        kind,
        commandId: 'elapsed-rtc',
        transport: 'messages.rtc',
        timeoutMs: 500,
        deadlineEpochMs: 1_000,
        count: 1,
        intervalMs: 1,
        send: { payload: true, ttlMs: 60_000 }
    });
    void running.catch(() => {});
    onTestFinished(async () => {
        admission.resolve({ kind: 'failed', detail: 'Test cleanup' });
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([running]);
        }
    });
    await vi.advanceTimersByTimeAsync(0);
    expect((await running).value).toMatchObject(
        kind === 'rtc.send'
            ? { sendObservation: { status: 'submitted' } }
            : { observations: [{ status: 'submitted', enqueued: false, backpressured: false }] }
    );
});

it('returns the still-submitted RTC evidence when the default admission budget ends', async () => {
    const { native } = await connectRtcRecipeRuntime();
    const admission = deferRtcAdmission();
    const running = native.send({ payload: true, ttlMs: 60_000 });
    void running.catch(() => {});
    onTestFinished(async () => {
        admission.resolve({ kind: 'failed', detail: 'Test cleanup' });
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([running]);
        }
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await running).toMatchObject({ message: { state: 'submitted', enqueued: false, backpressured: false } });
    expect(vi.getTimerCount()).toBe(0);
});

it.each(['messages.rtc', undefined] as const)('shares the stream command deadline across delayed frames for transport %s', async (transport) => {
    vi.setSystemTime(1_000);
    const { runtime, native } = await connectRtcRecipeRuntime();
    const admission = deferRtcAdmission();
    const running = runtime.run({
        kind: 'rtc.stream',
        commandId: 'bounded-stream',
        transport,
        timeoutMs: 500,
        deadlineEpochMs: 1_037,
        count: 2,
        intervalMs: 20,
        send: { payload: true, ttlMs: 60_000 }
    });
    void running.catch(() => {});
    onTestFinished(async () => {
        admission.resolve({ kind: 'failed', detail: 'Test cleanup' });
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([running]);
        }
    });
    await vi.advanceTimersByTimeAsync(37);
    expect((await running).value).toMatchObject({
        observations: [
            { status: 'submitted', durationMs: 37, enqueued: false, backpressured: false },
            { status: 'submitted', durationMs: 17, enqueued: false, backpressured: false }
        ]
    });
});

it('deducts sender connection time from the RTC admission deadline', async () => {
    vi.setSystemTime(1_000);
    const { native } = await connectRtcRecipeRuntime();
    const fixture = createBrowserMessageSenderFixture(64, facade.deliveries);
    const connection = Promise.withResolvers<typeof fixture.middleware>();
    fixture.connect.mockReturnValue(connection.promise);
    const admission = Promise.withResolvers<ALDeliveryAdmissionVerdict>();
    onTestFinished(() => {
        connection.resolve(fixture.middleware);
        admission.resolve({ kind: 'failed', detail: 'Test cleanup' });
    });
    vi.mocked(fixture.middleware.middleware.rtcRxStreamer.enqueueOutboxIfAbsent).mockImplementation(async (message) => ({
        message,
        verdict: await admission.promise,
        entries: [],
        trackedReceiptAlgo: 'none'
    }));
    facade.behavior.rtcMessageSend.mockImplementation(async (request) => await fixture.sender.sendRtc(request, undefined));
    let settled = false;
    const running = native.send({ payload: true, ttlMs: 60_000 }, 1_037);
    void running.catch(() => {});
    onTestFinished(async () => {
        connection.resolve(fixture.middleware);
        admission.resolve({ kind: 'failed', detail: 'Test cleanup' });
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([running]);
        }
    });
    void running.then(() => {
        settled = true;
    }, () => {});
    await vi.advanceTimersByTimeAsync(20);
    connection.resolve(fixture.middleware);
    await vi.advanceTimersByTimeAsync(16);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
    expect(await running).toMatchObject({ message: { state: 'submitted', enqueued: false } });
    expect(vi.getTimerCount()).toBe(0);
});

it.each(
    [
        { scenarioId: 'deadline-expiry', state: 'queued' },
        { scenarioId: 'delivery-baseline', state: 'queued' },
        { scenarioId: 'ordering-resync', state: 'queued' },
        { scenarioId: 'deadline-expiry', state: 'transport-accepted' },
        { scenarioId: 'delivery-baseline', state: 'transport-accepted' },
        { scenarioId: 'ordering-resync', state: 'transport-accepted' },
        { scenarioId: 'deadline-expiry', state: 'rejected' },
        { scenarioId: 'deadline-expiry', state: 'failed' }
    ] as const
)('requires successful admission for $scenarioId after the handle reaches $state', async ({ scenarioId, state }) => {
    const { runtime, native } = await connectRtcRecipeRuntime();
    const fixture = createBrowserMessageSenderFixture(64, facade.deliveries);
    if (state === 'rejected' || state === 'failed') {
        vi.mocked(fixture.middleware.middleware.rtcRxStreamer.enqueueOutboxIfAbsent).mockImplementation(async (message) => ({
            message,
            entries: [],
            trackedReceiptAlgo: 'none',
            verdict: state === 'rejected'
                ? { kind: 'refused', reason: 'unsupported', detail: 'Admission refused.' }
                : { kind: 'failed', detail: 'Admission failed.' }
        }));
    }
    facade.behavior.typedSend.mockImplementation(async (payload, options) => {
        const handle = await fixture.sender.sendTyped({ ...options, ack: 'receiver', typeId: 'alm.conformance', payload }, undefined);
        await handle.wait({ until: ['queued'], timeoutMs: 100 });
        if (state === 'transport-accepted') {
            fixture.registry.record({
                kind: 'attempt-started',
                carrier: 'rtc',
                msgId: handle.msgId,
                atMs: Date.now(),
                attemptId: 'attempt-1',
                traceId: 'trace-delivery'
            });
            fixture.registry.record({
                kind: 'attempt-settled',
                carrier: 'rtc',
                msgId: handle.msgId,
                atMs: Date.now(),
                attemptId: 'attempt-1',
                outcome: 'sent',
                submissionAttempted: true,
                detail: undefined,
                willRetry: false,
                traceId: 'trace-delivery'
            });
        }
        return handle;
    });
    const scenario = createAlmConformanceRecipes({
        group: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' },
        carrier: 'rtc',
        typeId: 'alm.conformance',
        senderConnection: 'aliceAlm',
        receiverConnection: 'receiver',
        deadlineMs: 18_000,
        laneFamilies: ['two-agent'],
        principalIdsByRole: {}
    }).find((entry) => entry.scenarioId === scenarioId)!;
    const commands = scenario.sender.commands.filter((command) =>
        command.kind === 'messages.send' ||
        // Keep the recipe's ordered-track refill interval between sends 1 and 299.
        (command.kind === 'wait' && command.match.topic === 'rallar.black-box.alm.pause') ||
        (command.kind === 'messages.observe' && command.commandId?.includes('observe-admitted')) ||
        (command.kind === 'assert' && command.commandId?.includes('assert-admitted'))
    );
    const running = runtime.run({ kind: 'recipe.run', commandId: 'conformance', recipe: { ...scenario.sender, commands } });
    void running.catch(() => {});
    onTestFinished(async () => {
        facade.deliveries.releaseAll();
        try {
            await native.close();
        }
        finally {
            await Promise.allSettled([running]);
        }
    });
    await vi.advanceTimersByTimeAsync(3_000);
    const result = await running;
    expect(result.ok, result.error?.message).toBe(state !== 'rejected' && state !== 'failed');
    if (state === 'rejected' || state === 'failed') {
        expect(runtime.state().failures.some((failure) => failure.error?.code === 'RALLAR_BLACK_BOX_ASSERT_FAILED')).toBe(true);
    }
});

/** A reply the sender's inbox hands the registry: its own identity, the request's correlation, never its payload. */
function toInboundReply(requestMsgId: string): RallarMessage<RallarMessagePayload> {
    return {
        ...toInboundRequest('reply-1', vi.fn()),
        payload: { secret: 'reply payload' },
        raw: {
            id: { v: 4, msgId: 'reply-1', ts: Date.now(), senderId: 'bob-session', traceId: 'trace-delivery' },
            route: { topicId: 'alm.conformance', contextId: 'room-1', resourceId: 'room-1' },
            payload: { typeId: 'alm.conformance', contentType: 'application/json', resource: '{}' },
            actions: { corrId: requestMsgId, replyToMsgId: requestMsgId }
        }
    };
}

function withTrace(message: RallarMessage<RallarMessagePayload>, traceId: string): RallarMessage<RallarMessagePayload> {
    return { ...message, traceId, raw: { ...message.raw, id: { ...message.raw.id, traceId } } };
}

function toInboundRequest(
    msgId: string,
    reply: RallarMessage<RallarMessagePayload>['reply']
): RallarMessage<RallarMessagePayload> {
    return {
        transport: 'ws',
        roomId: 'room-1',
        senderId: 'bob-session',
        traceId: 'trace-delivery',
        typeId: 'alm.conformance',
        topicId: 'alm.conformance',
        contextId: 'room-1',
        resourceId: 'room-1',
        payload: { n: 1 },
        raw: {
            id: { v: 4, msgId, ts: Date.now(), senderId: 'bob-session', traceId: 'trace-delivery' },
            route: { topicId: 'alm.conformance', contextId: 'room-1', resourceId: 'room-1' },
            payload: { typeId: 'alm.conformance', contentType: 'application/json', resource: '{}' }
        },
        receivedAtEpochMs: Date.now(),
        reply
    };
}

/** The reply handle the product's `reply()` opens: a unicast back to the requester under its correlation. */
function openReplyDelivery(requestMsgId: string): RallarMessageHandle {
    return facade.deliveries.open({
        message: {
            id: { v: 4, msgId: `reply-to-${requestMsgId}`, ts: Date.now(), senderId: 'client-1', traceId: 'trace-delivery' },
            route: { topicId: 'alm.conformance', contextId: 'room-1', resourceId: 'room-1' },
            payload: { typeId: 'alm.conformance', contentType: 'application/json', resource: '{}' },
            delivery: { ack: 'receiver', reliability: 'at-least-once' },
            actions: { corrId: requestMsgId, replyToMsgId: requestMsgId }
        },
        carrier: 'ws',
        readDeadlineEpochMs: Date.now
    });
}

interface ReceivingRuntime {
    readonly runtime: BlackBoxRallarRuntime;
    receive(message: RallarMessage<RallarMessagePayload>): void;
}

/** A send opens the typed channel, whose WS subscription then records what arrives. */
async function loadReceivingRuntime(): Promise<ReceivingRuntime> {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);
    await runtime.sendMessage(send);
    const listener = facade.records.typedWsListeners[0];
    if (listener === undefined) {
        throw new Error('The typed channel subscription was not recorded.');
    }
    return {
        runtime,
        receive: (message) => {
            void listener(message.payload, message);
        }
    };
}

it('awaits the reply of a retained handle and reports it without its payload', async () => {
    const runtime = await loadDeliveryRuntime();
    const delivery = openDelivery({ kind: 'admitted', durable: false, queuedAttempts: 1 });
    facade.behavior.typedSend.mockResolvedValue(delivery.handle);
    await runtime.connect(connection);
    await runtime.sendMessage(send);

    const awaiting = runtime.awaitReply({ ...query, timeoutMs: 1_000 });
    expect(facade.deliveries.recordReply(toInboundReply(delivery.msgId))).toEqual({ kind: 'matched' });

    expect(await awaiting).toEqual({
        handleId: 'h-1',
        status: 'replied',
        state: 'queued',
        corrId: delivery.msgId,
        reply: {
            msgId: 'reply-1',
            replyToMsgId: delivery.msgId,
            corrId: delivery.msgId,
            senderId: 'bob-session',
            typeId: 'alm.conformance',
            traceId: 'trace-delivery'
        }
    });
});

it('reports a reply wait that times out as its value, and one whose request ended undelivered', async () => {
    const runtime = await loadDeliveryRuntime();
    const delivery = openDelivery({ kind: 'admitted', durable: false, queuedAttempts: 1 });
    facade.behavior.typedSend.mockResolvedValue(delivery.handle);
    await runtime.connect(connection);
    await runtime.sendMessage(send);

    const awaiting = runtime.awaitReply({ ...query, timeoutMs: 50 });
    await vi.advanceTimersByTimeAsync(50);
    expect(await awaiting).toEqual({ handleId: 'h-1', status: 'timeout', state: 'queued', corrId: delivery.msgId });

    const cancelled = openDelivery({ kind: 'admitted', durable: false, queuedAttempts: 1 });
    facade.behavior.typedSend.mockResolvedValue(cancelled.handle);
    await runtime.sendMessage({ ...send, handleId: 'h-2' });
    await runtime.cancelDelivery({ ...query, handleId: 'h-2' });
    expect(await runtime.awaitReply({ ...query, handleId: 'h-2', timeoutMs: 1_000 })).toEqual({
        handleId: 'h-2',
        status: 'undelivered',
        state: 'cancelled',
        corrId: cancelled.msgId
    });
});

it('refuses a reply wait on a handle this page never sent', async () => {
    const runtime = await loadDeliveryRuntime();
    await runtime.connect(connection);

    await expect(runtime.awaitReply({ ...query, handleId: 'h-never', timeoutMs: 100 }))
        .rejects.toThrow('messages.awaitReply names no retained handle h-never.');
});

it('replies to the received message of a type by its arrival, and follows the reply under its own handle', async () => {
    const { runtime, receive } = await loadReceivingRuntime();
    const reply = vi.fn(async () => openReplyDelivery('request-2'));
    receive(toInboundRequest('request-1', vi.fn()));
    receive(toInboundRequest('request-2', reply));

    expect(await runtime.reply({ connection: 'aliceAlm', typeId: 'alm.conformance', index: 2, payload: { ok: true }, handleId: 'reply-h' }))
        .toEqual({
            handleId: 'reply-h',
            msgId: 'reply-to-request-2',
            replyToMsgId: 'request-2',
            traceId: 'trace-delivery',
            corrId: 'request-2'
        });
    expect(reply).toHaveBeenCalledWith({ ok: true });
    expect(await runtime.readReceipts({ connection: 'aliceAlm', handleId: 'reply-h' })).toMatchObject({ handleId: 'reply-h', state: 'submitted' });
});

it('keeps the last 16 received messages of a type and refuses a reply to an arrival it does not hold', async () => {
    const { runtime, receive } = await loadReceivingRuntime();
    const replies = Array.from({ length: 17 }, (_, index) => vi.fn(async () => openReplyDelivery(`request-${index + 1}`)));
    replies.forEach((reply, index) => receive(toInboundRequest(`request-${index + 1}`, reply)));

    expect(await runtime.reply({ connection: 'aliceAlm', typeId: 'alm.conformance', index: 1, payload: 1, handleId: 'oldest-held' }))
        .toMatchObject({ replyToMsgId: 'request-2' });
    for (const [typeId, index] of [['alm.conformance', 17], ['alm.other', 1]] as const) {
        await expect(runtime.reply({ connection: 'aliceAlm', typeId, index, payload: 1, handleId: 'none' })).rejects.toThrow(
            `${BLACK_BOX_RALLAR_DELIVERY_ERROR_MESSAGE_PREFIXES.replyRequestUnreceived}: messages.reply names no received ${typeId} message at index ${index}`
        );
    }
});
