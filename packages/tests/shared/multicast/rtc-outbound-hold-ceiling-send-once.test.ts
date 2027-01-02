import { Temporal } from '@js-temporal/polyfill';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { AL_RTC_OVERLAY_CAPABILITIES, toALCarrierQosInputProvider } from '@shared/al-contracts/al-carrier-capabilities.ts';
import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import { AL_WORK_CLAIM_HOLD_CEILING_MS } from '@shared/alm/work/al-work-claim-leases.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';
import { toCircuitBreaker } from '@shared/resilience/circuit-breaker.ts';
import { toRateLimiter } from '@shared/resilience/rate-limiter.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { QRtcDataChannel } from '@shared/webrtc/qrtc-data-channel.ts';
import { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';

import { decodeSentALMessage } from '../al-contracts/wire-form/decode-sent-al-message.ts';
import {
    createOutboundRuntimeWithWorkTask,
    OUTBOUND_LEASE_RECOVERY_BOUND_MS,
    runOutboundWorkTask
} from '../alm/outbound-runtime-test-fixture.ts';
import { installNativeRtcRuntime, type NativeRtcRuntime } from '../native-rtc-connection-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';
import { DeterministicRtcOfferIds } from '../webrtc/deterministic-rtc-offer-ids.ts';
import { createAgreeingRtcSendClocks } from '../webrtc/rtc-send-clocks-fixture.ts';
import { NO_RTC_GRANTED_TOPICS } from './rtc-granted-topic-reader-fixtures.ts';
import { KEYLESS_PUBLICATION_VERIFIER } from './rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from './rtc-topic-subscription-reader-fixtures.ts';

/** Longer than the hold ceiling, so every claim of the batch lapses before the held guard read answers. */
const HELD_GUARD_READ_MS = AL_WORK_CLAIM_HOLD_CEILING_MS + 10_000;

let nativeRuntime: NativeRtcRuntime;

beforeEach(() => {
    onTestFinished(() => {
        vi.useRealTimers();
    });
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const acquiredRuntime = installNativeRtcRuntime();
    onTestFinished(() => acquiredRuntime.dispose());
    nativeRuntime = acquiredRuntime;
});

describe('RTC outbound batch held past the work loop hold ceiling', () => {
    it('submits a send its batch already completed to the native channel once', async () => {
        const channel = createChannel();
        const native = nativeRuntime.createdConnections[0].channels[0];
        await native.open();
        const resources = createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage });
        const manager = createManager(channel, resources);
        const first = createMessage('send-0');
        const held = createMessage('send-1');
        // The second claim's guard read holds the batch past the ceiling after the first claim completed.
        const readSendGuards = resources.admissionStore.readSendGuards.bind(resources.admissionStore);
        let heldOnce = false;
        vi.spyOn(resources.admissionStore, 'readSendGuards').mockImplementation(async (message, send) => {
            if (!heldOnce && message.id.msgId === held.id.msgId) {
                heldOnce = true;
                await new Promise((resolve) => setTimeout(resolve, HELD_GUARD_READ_MS));
            }
            return await readSendGuards(message, send);
        });
        await manager.enqueueAllIfAbsent([first, held]);

        const batch = runOutboundWorkTask(manager);
        await vi.advanceTimersByTimeAsync(HELD_GUARD_READ_MS + 1_000);
        await batch;
        await vi.advanceTimersByTimeAsync(OUTBOUND_LEASE_RECOVERY_BOUND_MS);
        await runOutboundWorkTask(manager);
        await vi.advanceTimersByTimeAsync(1_000);

        const submittedMsgIds = native.sent.map((data) => decodeSentALMessage(String(data)).id.msgId as string);
        expect(submittedMsgIds.filter((msgId) => msgId === first.id.msgId)).toHaveLength(1);
    });
});

function createChannel(): QRtcDataChannel {
    const peer = new QRtcPeerConnection({ send: async () => {} }, {
        sessionId: 'self',
        peerSessionId: 'peer-1',
        token: 'fixture-token',
        iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 600_000 },
        isPolite: false,
        connectionGeneration: 1
    }, new DeterministicRtcOfferIds());
    onTestFinished(() => {
        peer.reset();
    });
    peer.connect();
    const channel = new QRtcDataChannel(peer, {
        faultPort: createPassThroughTransportFaultPort(),
        clocks: createAgreeingRtcSendClocks(),
        peerId: 'peer-1',
        dataChannelName: 'alm',
        flowControl: {}
    });
    onTestFinished(() => channel.reset());
    channel.connect(true);
    return channel;
}

function createManager(
    channel: QRtcDataChannel,
    resources: ALOutboundMessageRuntime.Resources<ALOutboundTransportMessage>
): WebRtcOverlayMulticastManager {
    const manager = createOutboundRuntimeWithWorkTask(() =>
        new WebRtcOverlayMulticastManager({
            quotaNow: Date.now,
            timers: createDefaultTimers(),
            creationNow: Temporal.Now.instant,
            connectionService: {
                input: { sessionId: 'self' },
                readyPeerIdsForLane: () => [channel.input.peerId],
                readPeer: (peerId) => peerId === channel.input.peerId ? { channel } : undefined
            },
            groupCache: new LatestRepository(),
            overlayCache: new LatestRepository(),
            layoutTransitionsCache: new LatestRepository(),
            plannedOverlayCache: new LatestRepository(),
            replacedLayoutOverlapMs: 15_000,
            multicasterFactory: () => {
                throw new Error('A direct send must not construct a room multicaster');
            },
            qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
            outboundDiagnostics: undefined,
            outboundSettlements: () => undefined,
            outboundRuntime: resources,
            circuitBreaker: toCircuitBreaker(),
            rateLimiter: toRateLimiter(),
            faultPort: createPassThroughTransportFaultPort(),
            dequeueResilience: createDefaultALOutboundDequeueResilience(),
            grantedTopics: NO_RTC_GRANTED_TOPICS,
            publicationCrypto: ROOM_PUBLICATION_CRYPTO,
            publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: 'self'
        })
    );
    onTestFinished(() => manager.dispose());
    return manager;
}

function createMessage(resourceId: string) {
    return newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'self',
        route: { topicId: 'chat', resourceId, contextId: 'direct' },
        toPeerId: 'peer-1',
        typeId: 'chat.message.v1',
        resource: { text: 'hello' },
        options: { ttlMs: 300_000, qos: { durability: { algo: 'volatile' } } }
    });
}
