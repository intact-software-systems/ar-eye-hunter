import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';
import {
    QRtcSignalingChannel,
    QRtcSignalingMsgType,
    type QRtcSignal,
    type QRtcSignalingMessage
} from '@shared/webrtc/qrtc-signaling-contracts.ts';

import {
    createNativeRtcConnectionFixture,
    installNativeRtcRuntime,
    SimulatedNativeRtcPeerConnection,
    type NativeRtcConnectionFixture,
    type NativeRtcRuntime
} from '../native-rtc-connection-fixture.ts';
import { SimulatedMediaStream, SimulatedMediaTrack, SimulatedRtcSender } from '../native-rtc-media-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../ungated-test-peer-admission.ts';

const SELF = 'a-self';
/** The greater session id makes the offer, so this page answers. */
const PEER = 'z-peer';
const REMOTE_GENERATION = 7;
const REFUSAL = 'Failed to execute \'setLocalDescription\' on \'RTCPeerConnection\': Failed to set local answer sdp: ' +
    'Fingerprint provided but no identity available.';

afterEach(() => {
    vi.restoreAllMocks();
});

interface AnsweringPage {
    readonly fixture: NativeRtcConnectionFixture;
    readonly runtime: NativeRtcRuntime;
    readonly lifecycle: readonly string[];
    readonly failures: readonly QRtcPeerConnection.SignalingFailure[];
}

/** A page whose first `refusals` answers the browser refuses. */
async function createAnsweringPage(refusals: number): Promise<AnsweringPage> {
    const runtime = installNativeRtcRuntime();
    const fixture = createNativeRtcConnectionFixture(
        {
            sessionId: SELF,
            token: 'fixture-token',
            iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 600_000 },
            dataChannelName: 'rtc-data-channel',
            rtcSignalingTopicId: 'rtc'
        },
        runtime,
        { faultPort: createPassThroughTransportFaultPort(), peerAdmission: UNGATED_TEST_PEER_ADMISSION }
    );
    onTestFinished(() => {
        fixture.dispose();
        runtime.dispose();
    });
    let refused = 0;
    const setLocalDescription = SimulatedNativeRtcPeerConnection.prototype.setLocalDescription;
    vi.spyOn(SimulatedNativeRtcPeerConnection.prototype, 'setLocalDescription').mockImplementation(
        async function (this: SimulatedNativeRtcPeerConnection, description) {
            if (this.signalingState === 'have-remote-offer' && refused < refusals) {
                refused++;
                throw new DOMException(REFUSAL, 'OperationError');
            }
            await setLocalDescription.call(this, description);
        }
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const lifecycle: string[] = [];
    const failures: QRtcPeerConnection.SignalingFailure[] = [];
    fixture.service.onRtcPeerLifecycleDo('refused-answer-observer', {
        onCreated: () => lifecycle.push('created'),
        onEstablished: () => lifecycle.push('established'),
        onDeleted: () => lifecycle.push('deleted'),
        onSignalingFailed: (_peer, failure) => failures.push(failure)
    });
    await fixture.service.connectSignaler();
    return { fixture, runtime, lifecycle, failures };
}

function fromPeer(signal: QRtcSignal): QRtcSignalingMessage {
    return {
        channel: QRtcSignalingChannel.RtcSignal,
        type: QRtcSignalingMsgType.Signal,
        fromId: PEER,
        toId: SELF,
        sessionId: PEER,
        token: 'peer-token',
        ...signal
    };
}

const offer = createPeerOffer('offer-1');

function createPeerOffer(offerId: string): QRtcSignalingMessage {
    return fromPeer({
        signalType: 'Offer',
        offerId,
        connectionGeneration: REMOTE_GENERATION,
        payload: { description: { type: 'offer', sdp: 'peer-offer-sdp' }, candidate: null }
    });
}

function candidate(name: string): QRtcSignalingMessage {
    return fromPeer({
        signalType: 'IceCandidate',
        connectionGeneration: REMOTE_GENERATION,
        payload: { description: null, candidate: { candidate: name, sdpMid: '0' } }
    });
}

function readPeer(fixture: NativeRtcConnectionFixture): WebRtcConnectionService.Peer {
    const peer = fixture.service.readPeer(PEER);
    if (!peer) {
        throw new Error('The answering page has no peer');
    }
    return peer;
}

function candidatesOf(native: SimulatedNativeRtcPeerConnection): readonly (string | undefined)[] {
    return native.receivedCandidates.map((received) => received?.candidate);
}

describe('an answer the browser refuses', () => {
    it('answers the same offer on a fresh native connection, and the peer stays the same', async () => {
        const { fixture, runtime, lifecycle, failures } = await createAnsweringPage(1);

        await fixture.receive(offer);

        const [refused, fresh] = runtime.createdConnections;
        const peer = readPeer(fixture);
        expect(runtime.createdConnections).toHaveLength(2);
        expect(refused.connectionState).toBe('closed');
        expect(peer.connection.status.pc).toBe(fresh);
        expect(fresh.receivedDescriptions).toEqual([{ type: 'offer', sdp: 'peer-offer-sdp' }]);
        expect(fixture.sentSignals).toMatchObject([{
            signalType: 'Answer',
            offerId: 'offer-1',
            connectionGeneration: peer.connection.input.connectionGeneration
        }]);
        expect(failures).toEqual([]);
        fresh.setConnected();
        expect(lifecycle).toEqual(['created', 'established']);
    });

    it('opens the lane that the offering page created', async () => {
        const { fixture, runtime } = await createAnsweringPage(1);
        await fixture.receive(offer);
        const fresh = runtime.createdConnections[1];
        fresh.setConnected();

        const channel = await fresh.receiveDataChannel('rtc-data-channel');
        await channel.open();

        await vi.waitFor(() => expect(readPeer(fixture).channel.isOpen()).toBe(true));
    });

    it('gives the fresh connection the candidates that came before the offer, during the refusal and after it', async () => {
        const { fixture, runtime } = await createAnsweringPage(1);
        await fixture.receive(candidate('before'));

        await Promise.all([fixture.receive(offer), fixture.receive(candidate('during'))]);
        await fixture.receive(candidate('after'));

        expect(candidatesOf(runtime.createdConnections[1])).toEqual(['before', 'during', 'after']);
        expect(readPeer(fixture).connection.readDiagnostics().pendingIceCandidateQueueLength).toBe(0);
    });

    it('sends on the fresh connection the tracks that the refused one sent', async () => {
        const { fixture, runtime } = await createAnsweringPage(1);
        await fixture.receive(candidate('before'));
        const sent: { readonly native: RTCPeerConnection; readonly track: MediaStreamTrack; readonly stream: MediaStream; }[] = [];
        vi.spyOn(SimulatedNativeRtcPeerConnection.prototype, 'addTrack').mockImplementation(
            function (this: SimulatedNativeRtcPeerConnection, track, stream) {
                sent.push({ native: this, track, stream });
                return new SimulatedRtcSender(track);
            }
        );
        const audio = new SimulatedMediaTrack('audio');
        const video = new SimulatedMediaTrack('video');
        const videoOnly = new SimulatedMediaStream('video-only', [video]);
        const { connection } = readPeer(fixture);
        await connection.setLocalMediaStream(new SimulatedMediaStream('both', [audio, video]));
        await connection.setLocalMediaStream(videoOnly);

        await fixture.receive(offer);

        const fresh = runtime.createdConnections[1];
        const sentOnFresh = sent.filter(({ native }) => native === fresh);
        expect(sentOnFresh.map(({ track }) => track.kind).sort()).toEqual(['audio', 'video']);
        expect(sentOnFresh.every(({ stream }) => stream === videoOnly)).toBe(true);
    });

    it('reports the answer when the fresh connection does not take the offer', async () => {
        const { fixture, runtime, failures } = await createAnsweringPage(1);
        const setRemoteDescription = SimulatedNativeRtcPeerConnection.prototype.setRemoteDescription;
        vi.spyOn(SimulatedNativeRtcPeerConnection.prototype, 'setRemoteDescription').mockImplementation(
            async function (this: SimulatedNativeRtcPeerConnection, description) {
                if (this === runtime.createdConnections[1]) {
                    throw new Error('offer not taken');
                }
                await setRemoteDescription.call(this, description);
            }
        );

        await fixture.receive(offer);

        expect(failures).toMatchObject([{ signalType: 'Answer', error: { message: 'offer not taken' } }]);
    });

    it('keeps a connection whose own offer was rolled back, because the peer may know it', async () => {
        const { fixture, runtime, failures } = await createAnsweringPage(1);
        await fixture.receive(candidate('before'));
        const [native] = runtime.createdConnections;
        vi.spyOn(native, 'currentLocalDescription', 'get').mockReturnValue(null);
        await native.onnegotiationneeded?.call(native, new Event('negotiationneeded'));

        await expect(fixture.receive(offer)).rejects.toThrow(REFUSAL);

        expect(runtime.createdConnections).toEqual([native]);
        expect(failures).toMatchObject([{ signalType: 'Answer' }]);
    });

    it('stops after three fresh connections and reports the answer that never left', async () => {
        const { fixture, runtime, failures } = await createAnsweringPage(Number.POSITIVE_INFINITY);

        await fixture.receive(offer);

        expect(runtime.createdConnections).toHaveLength(4);
        expect(fixture.sentSignals).toEqual([]);
        expect(failures).toMatchObject([{
            peerSessionId: PEER,
            signalType: 'Answer',
            admission: { outcome: 'never-admitted' },
            error: { message: REFUSAL }
        }]);
    });

    it('answers a copy of the offer whose answers were all refused', async () => {
        const { fixture, runtime } = await createAnsweringPage(4);
        await fixture.receive(offer);
        expect(fixture.sentSignals).toEqual([]);

        await fixture.receive(offer);

        expect(fixture.sentSignals).toMatchObject([{ signalType: 'Answer', offerId: 'offer-1' }]);
        expect(runtime.createdConnections.at(-1)?.signalingState).toBe('stable');
    });

    it('keeps a connection that has answered before', async () => {
        const { fixture, runtime, failures } = await createAnsweringPage(0);
        await fixture.receive(offer);
        const [native] = runtime.createdConnections;
        native.setConnected();
        vi.spyOn(native, 'setLocalDescription').mockRejectedValueOnce(new DOMException(REFUSAL, 'OperationError'));

        await expect(fixture.receive(createPeerOffer('offer-2'))).rejects.toThrow(REFUSAL);

        expect(runtime.createdConnections).toEqual([native]);
        expect(native.connectionState).toBe('connected');
        expect(failures).toMatchObject([{ signalType: 'Answer' }]);
    });

    it('keeps a connection that carries a channel of this page', async () => {
        const { fixture, runtime, failures } = await createAnsweringPage(1);
        fixture.service.ensurePeerConnectionStarted(PEER, true);

        await expect(fixture.receive(offer)).rejects.toThrow(REFUSAL);

        expect(runtime.createdConnections).toHaveLength(1);
        expect(failures).toMatchObject([{ signalType: 'Answer' }]);
    });

    it('leaves a peer alone that was removed while its answer was refused', async () => {
        const { fixture, runtime, failures } = await createAnsweringPage(0);
        vi.spyOn(SimulatedNativeRtcPeerConnection.prototype, 'setLocalDescription').mockImplementationOnce(async () => {
            fixture.service.removePeerIfPresent(PEER);
            throw new DOMException(REFUSAL, 'OperationError');
        });

        await fixture.receive(offer);

        expect(runtime.createdConnections).toHaveLength(1);
        expect(fixture.sentSignals).toEqual([]);
        expect(failures).toEqual([]);
    });
});

const newerOffer: QRtcSignalingMessage = fromPeer({
    signalType: 'Offer',
    offerId: 'offer-2',
    connectionGeneration: REMOTE_GENERATION + 1,
    payload: { description: { type: 'offer', sdp: 'newer-offer-sdp' }, candidate: null }
});

describe('an offer of a new remote connection to an established peer', () => {
    it('keeps the peer, which is open again once the fresh connection is', async () => {
        const { fixture, runtime, lifecycle } = await createAnsweringPage(0);
        await fixture.receive(offer);
        const { connection } = readPeer(fixture);
        const [established] = runtime.createdConnections;
        established.setConnected();
        expect(connection.isOpen()).toBe(true);

        await fixture.receive(newerOffer);

        expect(readPeer(fixture).connection).toBe(connection);
        expect(established.connectionState).toBe('closed');
        expect(connection.isOpen()).toBe(false);
        runtime.createdConnections[1].setConnected();
        expect(connection.isOpen()).toBe(true);
        expect(lifecycle).toEqual(['created', 'established']);
    });

    it('answers on another fresh connection when the browser refuses the first one', async () => {
        const { fixture, runtime } = await createAnsweringPage(0);
        await fixture.receive(offer);
        runtime.createdConnections[0].setConnected();
        vi.spyOn(SimulatedNativeRtcPeerConnection.prototype, 'setLocalDescription')
            .mockRejectedValueOnce(new DOMException(REFUSAL, 'OperationError'));

        await fixture.receive(newerOffer);

        expect(runtime.createdConnections).toHaveLength(3);
        expect(fixture.sentSignals.at(-1)).toMatchObject({ signalType: 'Answer', offerId: 'offer-2' });
    });

    it.each(['setRemoteDescription', 'setLocalDescription'] as const)(
        'removes the peer when the fresh connection cannot answer because %s fails',
        async (step) => {
            const { fixture, runtime, lifecycle } = await createAnsweringPage(0);
            await fixture.receive(offer);
            runtime.createdConnections[0].setConnected();
            vi.spyOn(SimulatedNativeRtcPeerConnection.prototype, step)
                .mockRejectedValue(new DOMException(REFUSAL, 'OperationError'));

            await fixture.receive(newerOffer);

            expect(fixture.service.readPeer(PEER)).toBeUndefined();
            expect(runtime.createdConnections.map((native) => native.connectionState))
                .toEqual(runtime.createdConnections.map(() => 'closed'));
            expect(lifecycle).toEqual(['created', 'established', 'deleted']);
        }
    );
});
