import { Temporal } from '@js-temporal/polyfill';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { AL_RTC_OVERLAY_CAPABILITIES, toALCarrierQosInputProvider } from '@shared/al-contracts/al-carrier-capabilities.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { RttMeasurementInfo } from '@shared/api/api-config.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';
import { toCircuitBreaker } from '@shared/resilience/circuit-breaker.ts';
import { toRateLimiter } from '@shared/resilience/rate-limiter.ts';
import { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { createDefaultWebRtcRxStreamerService, WebRtcRxStreamerService } from '@shared/services/web-rtc-rx-streamer-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { QRtcDataChannel } from '@shared/webrtc/qrtc-data-channel.ts';
import { QRtcMediaChannel } from '@shared/webrtc/qrtc-media-channel.ts';
import { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';

import { NO_RTC_GRANTED_TOPICS } from './multicast/rtc-granted-topic-reader-fixtures.ts';
import { KEYLESS_PUBLICATION_VERIFIER } from './multicast/rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from './multicast/rtc-topic-subscription-reader-fixtures.ts';
import { UNAVAILABLE_PUBLICATION_CRYPTO } from './signature/publication-crypto-fixtures.ts';
import { UNGATED_TEST_PEER_ADMISSION } from './ungated-test-peer-admission.ts';
import { DeterministicRtcOfferIds } from './webrtc/deterministic-rtc-offer-ids.ts';
import { createAgreeingRtcSendClocks } from './webrtc/rtc-send-clocks-fixture.ts';

interface StreamingEndpoint {
    readonly streamer: WebRtcRxStreamerService;
    readonly peer: WebRtcConnectionService.Peer;
    readonly wire: LoopbackDataChannel;
    readonly measurements: RttMeasurementInfo[];
}

interface StreamingPeer {
    readonly peer: WebRtcConnectionService.Peer;
    readonly wire: LoopbackDataChannel;
}

const SIGNALER = { send: async () => undefined, connect: async () => undefined };
const ICE_CANDIDATES = { iceServers: [], expiresAtEpochMs: 60_000 };

describe('RTC single-reporter heartbeat lifecycle', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'] });
    });

    afterEach(() => {
        vi.clearAllTimers();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('keeps the non-reporting endpoint responsive without publishing a second RTT stream', async () => {
        const reporter = createStreamingEndpoint('session-a', 'session-b');
        const responder = createStreamingEndpoint('session-b', 'session-a');
        openStreamingPair(reporter, responder);

        await vi.advanceTimersByTimeAsync(5_020);

        expect(reporter.measurements).toEqual([{
            sessionIdFrom: 'session-a',
            sessionIdTo: 'session-b',
            rttMs: 20,
            createdAtEpochMs: expect.any(Number),
            version: 2
        }]);
        expect(responder.measurements).toEqual([]);
        expect(reporter.wire.sent.map((message) => JSON.parse(message).pingType)).toEqual(['ping']);
        expect(responder.wire.sent.map((message) => JSON.parse(message).pingType)).toEqual(['pong']);
        expect(reporter.peer.channel.isOpen()).toBe(true);
        expect(responder.peer.channel.isOpen()).toBe(true);
    });

    it.each([-20_000, 20_000])('dates RTT creation conservatively despite device offset %i without changing elapsed RTT', async (offset) => {
        vi.setSystemTime(1_000_000 + offset);
        const serverNow = (): number => 1_000_000 + Math.floor(performance.now());
        const reporter = createStreamingEndpoint('session-a', 'session-b', {
            rttCreationNowEpochMs: () => serverNow() - 2,
            nowEpochMs: () => serverNow() + 22
        });
        const responder = createStreamingEndpoint('session-b', 'session-a');
        openStreamingPair(reporter, responder);

        await vi.advanceTimersByTimeAsync(5_020);

        expect(reporter.measurements).toEqual([expect.objectContaining({
            rttMs: 20,
            createdAtEpochMs: 1_005_018
        })]);
        expect(reporter.measurements[0]!.createdAtEpochMs).toBeLessThanOrEqual(serverNow());
    });

    it('continues answering remote pings after local reporting is disabled', async () => {
        const reporter = createStreamingEndpoint('session-a', 'session-b');
        const responder = createStreamingEndpoint('session-b', 'session-a');
        openStreamingPair(reporter, responder);
        responder.streamer.setRttReportingPeerIds(['session-a']);
        responder.streamer.setRttReportingPeerIds([]);

        await vi.advanceTimersByTimeAsync(5_020);

        expect(reporter.measurements.map((measurement) => measurement.rttMs)).toEqual([20]);
        expect(responder.measurements).toEqual([]);
        expect(responder.wire.sent.map((message) => JSON.parse(message).pingType)).toEqual(['pong']);
    });

    it('measures a peer whose channel fell back to connecting when its reporting began', async () => {
        const reporter = createStreamingEndpoint('session-a', 'session-b');
        const responder = createStreamingEndpoint('session-b', 'session-a');
        openStreamingPair(reporter, responder);
        reporter.streamer.setRttReportingPeerIds([]);
        reporter.wire.readyState = 'connecting';
        reporter.streamer.setRttReportingPeerIds(['session-b']);
        reporter.wire.readyState = 'open';

        await vi.advanceTimersByTimeAsync(5_020);

        expect(reporter.measurements.map((measurement) => measurement.rttMs)).toEqual([20]);
    });

    it('cleans up removed peers and resumes one monotonic stream after reconnect', async () => {
        const reporter = createStreamingEndpoint('session-a', 'session-b');
        const responder = createStreamingEndpoint('session-b', 'session-a');
        openStreamingPair(reporter, responder);
        await vi.advanceTimersByTimeAsync(5_020);

        responder.streamer.removePeer(responder.peer);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(reporter.measurements.map((measurement) => measurement.version)).toEqual([2]);

        responder.streamer.addPeer(responder.peer);
        responder.wire.open();
        await vi.advanceTimersByTimeAsync(5_000);
        expect(reporter.measurements.map((measurement) => measurement.version)).toEqual([2, 3]);
        expect(responder.measurements).toEqual([]);

        reporter.streamer.stopAllHeartbeats();
        responder.streamer.stopAllHeartbeats();
        const sentCount = reporter.wire.sent.length + responder.wire.sent.length;
        await vi.advanceTimersByTimeAsync(10_000);
        expect(reporter.wire.sent.length + responder.wire.sent.length).toBe(sentCount);
    });

    it('carries the reporting version across channel closure and peer replacement', async () => {
        const reporter = createStreamingEndpoint('session-a', 'session-b');
        const responder = createStreamingEndpoint('session-b', 'session-a');
        openStreamingPair(reporter, responder);
        await vi.advanceTimersByTimeAsync(5_020);

        reporter.wire.close();
        await vi.advanceTimersByTimeAsync(10_000);
        expect(reporter.measurements.map((measurement) => measurement.version)).toEqual([2]);
        reporter.peer.channel.connect(true);
        reporter.wire.open();
        await vi.advanceTimersByTimeAsync(5_020);
        expect(reporter.measurements.map((measurement) => measurement.version)).toEqual([2, 3]);

        reporter.streamer.removePeer(reporter.peer);
        reporter.streamer.addPeer(reporter.peer);
        reporter.wire.open();
        await vi.advanceTimersByTimeAsync(5_020);
        expect(reporter.measurements.map((measurement) => measurement.version)).toEqual([2, 3, 4]);
        expect(responder.measurements).toEqual([]);
    });

    it('numbers every peer\'s measurements from one counter, so a removed peer leaves no version behind', async () => {
        const reporter = createStreamingEndpoint('session-a', 'session-b');
        const responder = createStreamingEndpoint('session-b', 'session-a');
        openStreamingPair(reporter, responder);
        await vi.advanceTimersByTimeAsync(5_020);
        reporter.streamer.removePeer(reporter.peer);

        const toThirdPeer = createStreamingPeer('session-a', 'session-c');
        const third = createStreamingEndpoint('session-c', 'session-a');
        toThirdPeer.wire.remote = third.wire;
        third.wire.remote = toThirdPeer.wire;
        third.streamer.setRttReportingPeerIds([]);
        reporter.streamer.addPeer(toThirdPeer.peer);
        toThirdPeer.peer.channel.connect(true);
        reporter.streamer.setRttReportingPeerIds(['session-c']);
        toThirdPeer.wire.open();
        third.wire.open();
        await vi.advanceTimersByTimeAsync(5_020);

        expect(reporter.measurements.map((measurement) => [measurement.sessionIdTo, measurement.version])).toEqual([
            ['session-b', 2],
            ['session-c', 3]
        ]);
    });

    it('answers zero-origin pings but ignores malformed traffic and unsolicited passive pongs', async () => {
        const reporter = createStreamingEndpoint('session-a', 'session-b');
        const responder = createStreamingEndpoint('session-b', 'session-a');
        openStreamingPair(reporter, responder);
        reporter.streamer.setRttReportingPeerIds([]);
        for (
            const message of [
                { type: 'ping', pingType: 'invalid', ts: 0 },
                { type: 'ping', pingType: 'ping', ts: '0' },
                { type: 'ping', pingType: 'ping', ts: null },
                { type: 'ping', pingType: 'pong', ts: 0 }
            ]
        ) {
            reporter.wire.send(JSON.stringify(message));
        }
        await vi.advanceTimersByTimeAsync(20);
        expect(responder.wire.sent).toEqual([]);
        expect(responder.measurements).toEqual([]);

        reporter.wire.send(JSON.stringify({ type: 'ping', pingType: 'ping', ts: 0 }));
        await vi.advanceTimersByTimeAsync(20);
        expect(responder.wire.sent.map((message) => JSON.parse(message))).toEqual([{ type: 'ping', pingType: 'pong', ts: 0 }]);
        expect(reporter.measurements).toEqual([]);
    });

    it('resumes reporting without resetting versions or duplicating timers during refresh', async () => {
        const reporter = createStreamingEndpoint('session-a', 'session-b');
        const responder = createStreamingEndpoint('session-b', 'session-a');
        openStreamingPair(reporter, responder);
        await vi.advanceTimersByTimeAsync(5_020);
        reporter.streamer.setRttReportingPeerIds([]);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(reporter.measurements.map((measurement) => measurement.version)).toEqual([2]);

        reporter.streamer.setRttReportingPeerIds(['session-b']);
        reporter.streamer.setRttReportingPeerIds(['session-b']);
        await vi.advanceTimersByTimeAsync(5_020);
        expect(reporter.measurements.map((measurement) => measurement.version)).toEqual([2, 3]);

        reporter.streamer.removePeer(reporter.peer);
        reporter.wire.open();
        await vi.advanceTimersByTimeAsync(10_000);
        expect(reporter.measurements.map((measurement) => measurement.version)).toEqual([2, 3]);
    });
});

function createStreamingPeer(sessionId: string, peerSessionId: string): StreamingPeer {
    const connection = new QRtcPeerConnection(SIGNALER, {
        sessionId,
        peerSessionId,
        token: 'test-token',
        iceCandidates: ICE_CANDIDATES,
        isPolite: false,
        connectionGeneration: 1
    }, new DeterministicRtcOfferIds());
    const channel = new QRtcDataChannel(connection, {
        faultPort: createPassThroughTransportFaultPort(),
        clocks: createAgreeingRtcSendClocks(),
        peerId: peerSessionId,
        dataChannelName: 'rtc-test'
    });
    const wire = new LoopbackDataChannel();
    vi.spyOn(connection, 'createDataChannel').mockReturnValue(wire);
    const peer: WebRtcConnectionService.Peer = {
        peerId: peerSessionId,
        connection,
        channel,
        channels: new Map([['reliable', channel]]),
        media: new QRtcMediaChannel(connection, { peerId: peerSessionId })
    };
    return { peer, wire };
}

function createStreamingEndpoint(
    sessionId: string,
    peerSessionId: string,
    clocks: Pick<WebRtcRxStreamerService.Input, 'rttCreationNowEpochMs' | 'nowEpochMs'> = {}
): StreamingEndpoint {
    const { peer, wire } = createStreamingPeer(sessionId, peerSessionId);
    const connectionService = new WebRtcConnectionService(SIGNALER, {
        sessionId,
        token: 'test-token',
        iceCandidates: ICE_CANDIDATES,
        dataChannelName: 'rtc-test',

        rtcSignalingTopicId: 'rtc-signaling'
    }, {
        faultPort: createPassThroughTransportFaultPort(),
        createOfferId: new DeterministicRtcOfferIds().createOfferId,
        nowEpochMs: () => Date.now(),
        timers: createDefaultTimers(),
        readServerExpiryEpochMs: () => Date.now(),
        firstConnectionGeneration: Date.now(),
        writeRetainedSignalsDueNow: async () => [],
        peerAdmission: UNGATED_TEST_PEER_ADMISSION
    });
    const multicast = new WebRtcOverlayMulticastManager({
        quotaNow: Date.now,
        timers: createDefaultTimers(),
        creationNow: Temporal.Now.instant,
        connectionService: connectionService,
        groupCache: new LatestRepository(),
        overlayCache: new LatestRepository(),
        layoutTransitionsCache: new LatestRepository(),
        plannedOverlayCache: new LatestRepository(),
        replacedLayoutOverlapMs: 15_000,
        multicasterFactory: () => {
            throw new Error('Heartbeat traffic must not enter multicast');
        },
        qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
        outboundDiagnostics: undefined,
        outboundSettlements: undefined,
        outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage }),
        circuitBreaker: toCircuitBreaker(),
        rateLimiter: toRateLimiter(),
        faultPort: createPassThroughTransportFaultPort(),
        dequeueResilience: createDefaultALOutboundDequeueResilience(),
        grantedTopics: NO_RTC_GRANTED_TOPICS,
        publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
        publicationVerifier: KEYLESS_PUBLICATION_VERIFIER,
        topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
        selfPrincipalId: connectionService.input.sessionId
    });
    onTestFinished(() => multicast.dispose());
    const streamer = createDefaultWebRtcRxStreamerService({
        onOrderingSkip: () => {},
        ...clocks,
        multicast,
        publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
        sessionId
    });
    onTestFinished(() => streamer.dispose());
    const measurements: RttMeasurementInfo[] = [];
    streamer.onRttMeasurementDo('observations', {
        onHeartbeat: async (measurement) => {
            measurements.push(measurement);
        }
    });
    streamer.addPeer(peer);
    peer.channel.connect(true);
    return { streamer, peer, wire, measurements };
}

function openStreamingPair(reporter: StreamingEndpoint, responder: StreamingEndpoint): void {
    reporter.wire.remote = responder.wire;
    responder.wire.remote = reporter.wire;
    reporter.streamer.setRttReportingPeerIds(['session-b']);
    responder.streamer.setRttReportingPeerIds([]);
    reporter.wire.open();
    responder.wire.open();
}

class LoopbackDataChannel extends EventTarget implements RTCDataChannel {
    readonly label = 'rtc-test';
    readonly id = 1;
    readonly ordered = true;
    readonly protocol = '';
    readonly negotiated = false;
    readonly maxPacketLifeTime = null;
    readonly maxRetransmits = null;
    readonly bufferedAmount = 0;
    bufferedAmountLowThreshold = 0;
    binaryType: BinaryType = 'arraybuffer';
    readyState: RTCDataChannelState = 'connecting';
    onopen: RTCDataChannel['onopen'] = null;
    onclose: RTCDataChannel['onclose'] = null;
    onclosing: RTCDataChannel['onclosing'] = null;
    onerror: RTCDataChannel['onerror'] = null;
    onmessage: RTCDataChannel['onmessage'] = null;
    onbufferedamountlow: RTCDataChannel['onbufferedamountlow'] = null;
    remote: LoopbackDataChannel | undefined;
    readonly sent: string[] = [];

    open(): void {
        this.readyState = 'open';
        this.onopen?.call(this, new Event('open'));
    }

    close(): void {
        this.readyState = 'closed';
        this.onclose?.call(this, new Event('close'));
    }

    send(data: string | Blob | ArrayBuffer | ArrayBufferView<ArrayBuffer>): void {
        if (typeof data !== 'string' || !this.remote) {
            throw new Error('The heartbeat wire requires a connected JSON string transport');
        }
        this.sent.push(data);
        const remote = this.remote;
        setTimeout(() => remote.onmessage?.call(remote, new MessageEvent('message', { data })), 10);
    }
}
