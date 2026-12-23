import { describe, expect, it, vi } from 'vitest';

import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALControlMessage, type ALPeerControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import type { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createDefaultInMemoryALOutboundRuntimeStores, createVolatileALOutboundMemory } from '@shared/alm/al-runtime-stores.ts';
import { ALInboundAcknowledgementEvidence } from '@shared/alm/inbound/control/al-inbound-acknowledgement-evidence.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { ALWorkBatchObservations } from '@shared/alm/work/al-work-batch-observations.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { drainUntil } from '../advance-until.ts';
import {
    advanceSettlingReceiptSignatures,
    createInboundTestRuntime,
    createInboundTestStores,
    InboundTestReceiptSignatures,
    RECEIPT_SIGNATURE_STEP_MS
} from '../alm/inbound-runtime-test-fixture.ts';
import { SLOW_SIGN_MS, toSlowlySigningPublicationCrypto } from '../signature/publication-crypto-fixtures.ts';
import { createRtcGrantedTopicsFixture } from './rtc-granted-topic-reader-fixtures.ts';
import { createRtcOriginOverlayFixture, ORIGIN_ROOM, useFakeClock, type RtcOriginOverlayFixture } from './rtc-origin-overlay-fixture.ts';
import { PUBLICATION_TOPIC_ID } from './rtc-publication-proof-fixtures.ts';
import { createChainHop, createRelayChain, deliverEach, GRANTED_TYPE_ID } from './rtc-relay-chain-test-support.ts';
import { GRANTS } from './rtc-relay-gap-chain-fixture.ts';
import { readGapRequestNumber } from './rtc-relay-gap-nack-fixture.ts';
import type { RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';
import { createRtcTopicSubscriptionsFixture } from './rtc-topic-subscription-reader-fixtures.ts';

interface RelayPath {
    readonly origin: RtcOriginOverlayFixture;
    readonly relay: RtcRelayOverlayFixture;
    readonly leaf: RtcRelayOverlayFixture;
    readonly registry: BrowserRallarDeliveryRegistry;
    readonly backend: InMemoryAdmissionBackend;
    /** Every WebCrypto signature the relay's and the leaf's page keys started, receipt or publication proof. */
    readonly receiptSignatures: InboundTestReceiptSignatures;
}

const ACK_WAIT_MS = 10_000;
const RELEASE_WAIT_MS = 30_000;
/** A session waits for a missing copy 7 to 10.5 s after the gap opens, then gives it up (ruled 2026-12-17). */
const GAP_WAIT_LEAST_MS = AL_MESSAGE_RESOURCE_LIMITS.gapRenewalIntervalsMs.reduce((sum, intervalMs) => sum + intervalMs, 0);
const GAP_WAIT_MOST_MS = GAP_WAIT_LEAST_MS * AL_MESSAGE_RESOURCE_LIMITS.gapRenewalMaxStretch;

describe('RTC relay storage latency at the origin', () => {
    useFakeClock();

    it.each([
        { delayMs: 64, pauseClaims: true, readFails: false },
        { delayMs: 10_001, pauseClaims: true, readFails: false },
        { delayMs: 10_001, pauseClaims: false, readFails: false },
        { delayMs: 10_001, pauseClaims: true, readFails: true }
    ])('ACK after $delayMs ms, queue paused $pauseClaims, read fails $readFails', async ({ delayMs, pauseClaims, readFails }) => {
        const { origin, relay, leaf, registry, backend } = await createRelayPath();
        const first = toTrackMessage(1, 'all-logical-recipients');
        const handle = registry.open({ message: first, carrier: 'rtc', readDeadlineEpochMs: Date.now });
        await origin.manager.enqueueLegIfAbsent(first, 'hold');
        const wait = handle.wait({ until: ['acknowledged'], timeoutMs: ACK_WAIT_MS });
        await drainUntil(() => origin.channels.r!.sent.length > 0);
        await relay.receive(origin.channels.r!.sent[0]!, 'a');
        await drainUntil(async () => (await relay.readSent('c')).length > 0);
        await leaf.receive((await relay.readSent('c'))[0]!, 'r');
        await drainUntil(async () => (await leaf.readSent('r')).some(isDeliveryAck));
        expect(leaf.delivered.map((message) => message.id.msgId)).toEqual([handle.msgId]);
        await deliverEach(await leaf.readSent('r'), relay, 'c');
        await drainUntil(async () => (await relay.readSent('a')).some(isDeliveryAck));
        const ack = (await relay.readSent('a')).find(isDeliveryAck)!;
        expect(handle.lifecycle().state).toBe('transport-accepted');

        const ingress = createInboundTestRuntime({
            stores: createInboundTestStores({ namespace: 'origin', storage: 'memory', observer: createPassThroughIndexedDbOperationObserver() }),
            carrier: 'rtc',
            selfPeerId: 'a',
            effectWorkerId: 'origin',
            acknowledgementCapture: { evidence: ALInboundAcknowledgementEvidence, batchObservations: ALWorkBatchObservations },
            onControlMessage: async (control) => {
                const result = await origin.manager.acceptControlMessage(control);
                expect(result.kind).toBe(pauseClaims ? 'committed' : 'rejected');
            }
        });

        const release = Promise.withResolvers<void>();
        const entered = Promise.withResolvers<void>();
        if (pauseClaims) {
            pauseClaimsUntil(backend, release.promise);
        }
        const closed = new Error('Origin store closed');
        const readWithin = backend.readWithin.bind(backend);
        vi.spyOn(backend, 'readWithin').mockImplementationOnce(async (read) => {
            entered.resolve();
            await release.promise;
            if (readFails) {
                throw closed;
            }
            return readWithin(read);
        });
        const admission = ingress.runtime.admitIncomingMessage(ack, { kind: 'rtc-peer', peerId: 'r' });
        await entered.promise;
        try {
            await vi.advanceTimersByTimeAsync(delayMs);
            if (delayMs > ACK_WAIT_MS && pauseClaims) {
                expect(await wait).toMatchObject({ status: 'timeout', lifecycle: { state: 'transport-accepted' } });
            }
        }
        finally {
            release.resolve();
        }
        if (readFails) {
            await expect(admission).rejects.toBe(closed);
        }
        else {
            await admission;
        }
        expect(ingress.diagnostics).toContainEqual(expect.objectContaining({
            kind: 'acknowledgement-association',
            incoming: expect.objectContaining({ controlMsgId: ack.id.msgId, subjectMsgId: handle.msgId }),
            terminalOrigin: true,
            result: readFails ? 'threw' : 'control'
        }));
        if (!pauseClaims) {
            expect(await wait).toMatchObject({
                status: 'settled',
                lifecycle: { state: 'failed', evidence: { failure: { kind: 'receipt-exhausted', cause: 'budget' } } }
            });
            return;
        }
        if (delayMs < ACK_WAIT_MS) {
            expect(await wait).toMatchObject({ status: 'settled', lifecycle: { state: 'acknowledged' } });
        }
        expect(handle.lifecycle().state).toBe(readFails ? 'transport-accepted' : 'acknowledged');
    });

    it.each([
        { delayMs: 64, signing: 'at once' as const },
        { delayMs: 30_001, signing: 'at once' as const },
        { delayMs: 30_001, signing: 'slowly' as const }
    ])('releases message 2 with origin queue reservations paused for $delayMs ms, the leaf signing $signing', async ({ delayMs, signing }) => {
        const { origin, relay, leaf, registry, backend, receiptSignatures } = await createRelayPath(signing);
        const second = toTrackMessage(2, 'none');
        const handle = registry.open({ message: second, carrier: 'rtc', readDeadlineEpochMs: Date.now });
        const { channel, sent } = origin.channels.r!;
        // The fixture captures sendJson before QRtcDataChannel would consult its fault port.
        const send = vi.mocked(channel.sendJson);
        const write = send.getMockImplementation()!;
        send.mockImplementation((message, options) =>
            decodePersistedALMessageValue(message).id.msgId === handle.msgId
                ? { status: 'dropped', reason: 'Transport fault hold', bufferedAmount: 0 }
                : write(message, options)
        );

        for (const message of [toTrackMessage(1, 'none'), second, toTrackMessage(3, 'none')]) {
            const result = await origin.manager.enqueueLegIfAbsent(message, 'hold');
            expect(result.verdict.kind).toBe('admitted');
        }
        await drainUntil(() => sent.length >= 2);
        expect(sent.map((message) => message.ordering?.seq)).toEqual([1, 3]);
        await deliverEach(sent, relay, 'a');
        await drainUntil(async () => (await relay.readSent('c')).length >= 2);
        await deliverEach(await relay.readSent('c'), leaf, 'r');

        for (const request of [1, 2]) {
            if (request === 2) {
                await vi.advanceTimersByTimeAsync(1_800);
            }
            const matches = (message: ALMessage) => readGapRequestNumber(message, 'c') === request;
            await drainUntil(async () => (await leaf.readSent('r')).some(matches));
            await relay.receive((await leaf.readSent('r')).find(matches)!, 'c');
            await drainUntil(async () => (await relay.readSent('a')).some(matches));
            const outcome = await origin.manager.acceptControlMessage((await relay.readSent('a')).find(matches)!);
            expect(outcome.kind).toBe('committed');
        }

        // The clock moved on while the deliveries settled; the leaf's first request keeps the time the gap opened.
        const gapOpenedAtMs = (await leaf.readSent('r')).find((message) => readGapRequestNumber(message, 'c') === 1)!.id.ts;

        const release = Promise.withResolvers<void>();
        const blocked = pauseClaimsUntil(backend, release.promise);
        send.mockImplementation(write);
        const wait = handle.wait({ until: ['transport-accepted'], timeoutMs: RELEASE_WAIT_MS });
        // A stall longer than the leaf's wait outlasts it: the leaf holds 3 until the wait ends, then gives 2 up.
        const outlastsLeafWait = delayMs > GAP_WAIT_MOST_MS;
        try {
            if (outlastsLeafWait) {
                const heldMs = gapOpenedAtMs + GAP_WAIT_LEAST_MS - 1 - Date.now();
                await advanceSettlingReceiptSignatures(receiptSignatures, heldMs, RECEIPT_SIGNATURE_STEP_MS);
                expect(leaf.heard).toEqual(['1']);
                await advanceSettlingReceiptSignatures(receiptSignatures, delayMs - heldMs, RECEIPT_SIGNATURE_STEP_MS);
            }
            else {
                await advanceSettlingReceiptSignatures(receiptSignatures, delayMs, RECEIPT_SIGNATURE_STEP_MS);
            }
            expect(blocked()).toBe(true);
            expect(sent.map((message) => message.ordering?.seq)).toEqual([1, 3]);
            if (delayMs > RELEASE_WAIT_MS) {
                expect(await wait).toMatchObject({ status: 'timeout' });
            }
        }
        finally {
            release.resolve();
        }
        await vi.advanceTimersByTimeAsync(250);
        await drainUntil(() => sent.some((message) => message.id.msgId === handle.msgId));
        if (delayMs < RELEASE_WAIT_MS) {
            expect(await wait).toMatchObject({ status: 'settled' });
        }
        expect(handle.lifecycle().state).toBe('transport-accepted');

        expect(leaf.heard).toEqual(outlastsLeafWait ? ['1', 'gave-up 2-2', '3'] : ['1']);
        await relay.receive(sent.find((message) => message.id.msgId === handle.msgId)!, 'a');
        await drainUntil(async () => (await relay.readSent('c')).some((message) => message.id.msgId === handle.msgId));
        await leaf.receive((await relay.readSent('c')).find((message) => message.id.msgId === handle.msgId)!, 'r');
        if (outlastsLeafWait) {
            // 2 arrives below the position the give-up moved: refused, and told nothing more.
            await drainUntil(async () => (await leaf.readSentControls('r')).some((control) => isBeforeEntryNack(control, handle.msgId)));
            expect(leaf.heard).toEqual(['1', 'gave-up 2-2', '3']);
            expect(leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 3]);
            return;
        }
        await drainUntil(() => leaf.delivered.length >= 3);
        expect(leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
        expect(leaf.heard).toEqual(['1', '2', '3']);
    });
});

function isDeliveryAck(message: ALMessage): boolean {
    const control = decodeALControlMessage(message).right;
    return control?.type === 'ack' && control.payload.logicalRecipientPeerId === 'c' && control.payload.status === 'delivered';
}

function isBeforeEntryNack(control: ALPeerControlMessage, msgId: string): boolean {
    return control.type === 'nack' && control.payload.msgId === msgId && control.payload.reason === 'before-entry';
}

function pauseClaimsUntil(backend: InMemoryAdmissionBackend, release: Promise<void>): () => boolean {
    let blocked = false;
    const reserve = backend.workQueue.reserveEntries.bind(backend.workQueue);
    vi.spyOn(backend.workQueue, 'reserveEntries').mockImplementation(async (request) => {
        blocked = true;
        await release;
        return reserve(request);
    });
    return () => blocked;
}

/** `slowly`: each of the leaf's signatures settles `SLOW_SIGN_MS` of real time late; `at once`: as WebCrypto signs. */
async function createRelayPath(leafSigning: 'at once' | 'slowly' = 'at once'): Promise<RelayPath> {
    const chain = await createRelayChain(['a', 'r', 'c'], GRANTS);
    const { backend } = createVolatileALOutboundMemory({ nowMs: Date.now, workNowMs: Date.now }, undefined);
    const registry = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        retainTerminalMs: 60_000,
        maxEntries: 3,
        cancel: () => {
            throw new Error('A timeout must not cancel the send');
        }
    });
    const origin = createRtcOriginOverlayFixture({
        snapshot: chain.snapshot,
        nextHopPeerIds: ['r'],
        publicationCrypto: chain.keys.a,
        grantedTopics: createRtcGrantedTopicsFixture([PUBLICATION_TOPIC_ID]),
        stores: createDefaultInMemoryALOutboundRuntimeStores({ nowMs: Date.now, decodePrepared: decodeALOutboundTransportMessage, outboundBackend: backend }),
        onSettlement: (settlement) => registry.record(settlement)
    });
    const receiptSignatures = new InboundTestReceiptSignatures();
    const relay = createChainHop(chain, {
        selfPeerId: 'r',
        neighbourPeerIds: ['a', 'c'],
        publicationCrypto: receiptSignatures.toObservedPublicationCrypto(chain.keys.r!)
    });
    const leafCrypto = leafSigning === 'slowly' ? toSlowlySigningPublicationCrypto(chain.keys.c!, SLOW_SIGN_MS) : chain.keys.c!;
    const leaf = createChainHop(chain, {
        selfPeerId: 'c',
        publicationCrypto: receiptSignatures.toObservedPublicationCrypto(leafCrypto),
        neighbourPeerIds: ['r'],
        topicSubscriptions: createRtcTopicSubscriptionsFixture([PUBLICATION_TOPIC_ID])
    });
    return { origin, relay, leaf, registry, backend, receiptSignatures };
}

function toTrackMessage(seq: number, ack: 'none' | 'all-logical-recipients'): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: PUBLICATION_TOPIC_ID, resourceId: 'feed-' + seq, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: GRANTED_TYPE_ID,
        resource: { seq },
        options: { ack, reliability: 'at-least-once', ttlMs: 90_000, traceId: 'trace-' + seq, orderingKey: 'feed', seq }
    });
}
