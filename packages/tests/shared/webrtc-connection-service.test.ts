import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { isPeerSetupStarted, WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { QRtcSignalingAdmissionError } from '@shared/webrtc/qrtc-signaling-admission.ts';
import {
    QRtcSignalingChannel,
    QRtcSignalingMessage,
    QRtcSignalingMsgType,
    QRtcSignalingType,
    type QRtcSignalingTransport
} from '@shared/webrtc/qrtc-signaling-contracts.ts';

import {
    createNativeRtcConnectionFixture,
    installNativeRtcRuntime,
    NativeIceCandidateEvent,
    NativeRtcConnectionFixture,
    NativeRtcRuntime
} from './native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from './ungated-test-peer-admission.ts';
import { DeterministicRtcOfferIds } from './webrtc/deterministic-rtc-offer-ids.ts';

const FIRST_CONNECTION_GENERATION = 500;

let runtime: NativeRtcRuntime;
const fixtures: NativeRtcConnectionFixture[] = [];
beforeEach(() => {
    runtime = installNativeRtcRuntime();
});
afterEach(() => {
    for (const fixture of fixtures.splice(0)) {
        fixture.dispose();
    }
    runtime.dispose();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

function createInput(): WebRtcConnectionService.InputDto {
    return {
        sessionId: 'a-self',
        token: 'private-transport-token',
        dataChannelName: 'room',
        rtcSignalingTopicId: 'rtc',
        iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 1_000 }
    };
}

function createFixture(
    input = createInput(),
    peerAdmission: WebRtcConnectionService.PeerAdmission = UNGATED_TEST_PEER_ADMISSION
): NativeRtcConnectionFixture {
    const fixture = createNativeRtcConnectionFixture(input, runtime, {
        faultPort: createPassThroughTransportFaultPort(),
        peerAdmission
    });
    fixtures.push(fixture);
    return fixture;
}

function offer(peerId = 'z-peer', offerId = 'offer-1'): QRtcSignalingMessage {
    return {
        channel: QRtcSignalingChannel.RtcSignal,
        type: QRtcSignalingMsgType.Signal,
        fromId: peerId,
        toId: 'a-self',
        sessionId: peerId,
        token: 'private-peer-token',
        signalType: QRtcSignalingType.Offer,
        offerId,
        connectionGeneration: 1,
        payload: { description: { type: 'offer', sdp: 'private-offer-sdp' }, candidate: null }
    };
}

function budgetInput(): WebRtcConnectionService.InputDto {
    return {
        ...createInput(),
        peerEstablishmentTimeout: { enabled: true, timeoutMs: 50 },
        peerConnectionAttemptBudget: { enabled: true, maxAttempts: 2, maxTotalDurationMs: 100, cooldownMs: 30 }
    };
}

describe('WebRtcConnectionService signaling and creation', () => {
    it('rejects a forged nested peer identity before peer allocation', async () => {
        const fixture = createFixture(budgetInput());
        await fixture.service.connectSignaler();
        await expect(fixture.receiveResource(JSON.stringify(offer('victim')), 'attacker')).rejects.toThrow(
            'RTC signaling identity does not match its AL envelope'
        );
        expect(runtime.createdConnections).toHaveLength(0);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(0);
    });
    it('decodes a real offer and ICE into the native peer without logging credentials or payloads', async () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        const fixture = createFixture();
        await fixture.service.connectSignaler();
        await fixture.receive(offer());
        await fixture.receive({
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: 'z-peer',
            toId: 'a-self',
            sessionId: 'z-peer',
            token: 'private-peer-token',
            signalType: QRtcSignalingType.IceCandidate,
            connectionGeneration: 1,
            payload: { description: null, candidate: { candidate: 'private-candidate', sdpMid: '0', sdpMLineIndex: 0 } }
        });
        expect(fixture.nativePeer('z-peer').receivedDescriptions).toEqual([{ type: 'offer', sdp: 'private-offer-sdp' }]);
        expect(fixture.nativePeer('z-peer').receivedCandidates).toEqual([{ candidate: 'private-candidate', sdpMid: '0', sdpMLineIndex: 0 }]);
        expect(fixture.sentSignals).toMatchObject([{ signalType: 'Answer', toId: 'z-peer' }]);
        expect(JSON.stringify(log.mock.calls)).not.toMatch(/private-(transport-token|peer-token|offer-sdp|candidate)/);
    });

    it.each([
        { channel: 'wrong' },
        { type: 'wrong' },
        { signalType: 'unknown' },
        { fromId: '' },
        { token: 1 },
        { offerId: undefined },
        { offerId: null },
        { offerId: '' },
        { offerId: '   ' },
        { offerId: 17 },
        { payload: { description: { type: 'offer', sdp: 42 }, candidate: null } },
        { payload: { description: { type: 'answer', sdp: 'sdp' }, candidate: null } },
        { payload: { description: { type: 'offer', sdp: 'sdp' }, candidate: { candidate: 'extra' } } },
        { signalType: 'IceCandidate', payload: { description: null, candidate: { candidate: 12 } } }
    ])('rejects malformed signaling before native creation: %j', async (invalid) => {
        const fixture = createFixture(budgetInput());
        await fixture.service.connectSignaler();
        await expect(fixture.receiveResource(JSON.stringify({ ...offer(), ...invalid }))).rejects.toThrow();
        expect(runtime.createdConnections).toHaveLength(0);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(0);
    });

    it('keeps malformed JSON diagnostics free of serialized secret fragments', async () => {
        const fixture = createFixture();
        await fixture.service.connectSignaler();
        const received = fixture.receiveResource('{"private-peer-token":"private-offer-sdp",BROKEN}');
        await expect(received).rejects.toThrow('Invalid RTC signaling message');
        await expect(received).rejects.not.toHaveProperty('cause');
        expect(runtime.createdConnections).toHaveLength(0);
    });

    it('rejects an uncorrelated old answer before it reaches the current native offer', async () => {
        const fixture = createFixture();
        await fixture.service.connectSignaler();
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        const native = fixture.nativePeer('z-peer');
        await native.onnegotiationneeded?.call(native, new Event('negotiationneeded'));
        await expect(fixture.receiveResource(JSON.stringify({
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: 'z-peer',
            toId: 'a-self',
            sessionId: 'z-peer',
            token: 'test-token',
            signalType: 'Answer',
            connectionGeneration: 1,
            payload: { description: { type: 'answer', sdp: 'old-answer' }, candidate: null }
        }))).rejects.toThrow('Invalid RTC signaling message');
        expect(native.receivedDescriptions).toEqual([]);
        expect(native.signalingState).toBe('have-local-offer');
    });

    it('removes a still-establishing peer at once when an older remote connection answers its offer', async () => {
        const fixture = createFixture(budgetInput());
        await fixture.service.connectSignaler();
        await fixture.receive({ ...offer(), connectionGeneration: 5 });
        const native = fixture.nativePeer('z-peer');
        await native.onnegotiationneeded?.call(native, new Event('negotiationneeded'));
        const localOffer = fixture.sentSignals.find((signal) => signal.signalType === QRtcSignalingType.Offer);
        await fixture.receive({
            ...offer(),
            signalType: QRtcSignalingType.Answer,
            offerId: localOffer?.signalType === QRtcSignalingType.Offer ? localOffer.offerId : 'missing-offer',
            connectionGeneration: 4,
            payload: { description: { type: 'answer', sdp: 'older-answer' }, candidate: null }
        });

        expect(fixture.service.readPeer('z-peer')).toBeUndefined();
        expect(native.connectionState).toBe('closed');
        expect(native.receivedDescriptions).toEqual([{ type: 'offer', sdp: 'private-offer-sdp' }]);
    });

    it('validates direct accepted-peer signaling before allocating native resources', async () => {
        const fixture = createFixture(budgetInput());
        const result = await fixture.service.acceptPeerIfAbsent(
            'z-peer',
            JSON.parse(JSON.stringify({ ...offer(), payload: { description: 17, candidate: null } }))
        );
        expect(result.left?.kind).toBe('signal-handle-failed');
        expect(runtime.createdConnections).toHaveLength(0);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(0);
    });

    it('sends what met a closed socket once the socket is open again: the newest open offer, and each candidate', async () => {
        const fixture = createFixture();
        const connect = vi.spyOn(fixture.signaler, 'connect');
        await fixture.service.connectSignaler();
        const send = vi.spyOn(fixture.signaler, 'send').mockRejectedValue(
            new QRtcSignalingAdmissionError({ kind: 'unroutable', reason: 'no-route', detail: 'closed' }, 'signal-1', 'closed')
        );
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        const native = fixture.nativePeer('z-peer');
        await native.onnegotiationneeded?.call(native, new Event('negotiationneeded'));
        await native.onicecandidate?.call(native, new NativeIceCandidateEvent('candidate-1'));
        await native.onicecandidate?.call(native, new NativeIceCandidateEvent('candidate-2'));
        send.mockRestore();
        const { callbacks } = connect.mock.calls[0]![0];

        await callbacks.onOpen('a-self', 'token');
        await callbacks.onOpen('a-self', 'token');

        expect(fixture.sentSignals.map(({ signalType, payload }) => payload.candidate?.candidate ?? signalType))
            .toEqual(['Offer', 'candidate-1', 'candidate-2']);
    });

    it('rejects another recipient and ignores self signals and missing-peer answers', async () => {
        const fixture = createFixture();
        await fixture.service.connectSignaler();
        await expect(fixture.receive({ ...offer(), toId: 'other' })).rejects.toThrow('RTC signaling identity does not match its AL envelope');
        await fixture.receive(offer('a-self'));
        await fixture.receive({
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: 'z-peer',
            toId: 'a-self',
            sessionId: 'z-peer',
            token: 'private-peer-token',
            signalType: 'Answer',
            connectionGeneration: 1,
            offerId: 'offer-1',
            payload: { description: { type: 'answer', sdp: 'answer' }, candidate: null }
        });
        expect(runtime.createdConnections).toHaveLength(0);
    });

    it('queues legitimate early ICE until an offer supplies the remote description', async () => {
        const fixture = createFixture();
        await fixture.service.connectSignaler();
        await fixture.receive({
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: 'z-peer',
            toId: 'a-self',
            sessionId: 'z-peer',
            token: 'private-peer-token',
            signalType: 'IceCandidate',
            connectionGeneration: 1,
            payload: { description: null, candidate: { candidate: 'ice' } }
        });
        expect(fixture.nativePeer('z-peer').receivedCandidates).toEqual([]);
        await fixture.receive(offer());
        expect(fixture.nativePeer('z-peer').receivedCandidates).toEqual([{ candidate: 'ice' }]);
        expect(runtime.createdConnections).toHaveLength(1);
    });

    it.each([false, 'deny', { decision: 'deny', reason: 'not-desired' }] satisfies WebRtcConnectionService.PeerCreationDecision[])(
        'denies inbound creation without attempts for policy %j',
        async (decision) => {
            const fixture = createFixture(budgetInput(), { ...UNGATED_TEST_PEER_ADMISSION, decideInbound: () => decision });
            await fixture.service.connectSignaler();
            await fixture.receive(offer());
            expect(runtime.createdConnections).toHaveLength(0);
            expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(0);
        }
    );

    it('requests durable retry while inbound peer admission is transient', async () => {
        const fixture = createFixture(budgetInput(), {
            ...UNGATED_TEST_PEER_ADMISSION,
            decideInbound: () => ({
                decision: 'retry',
                reason: 'stage-layout-mismatch'
            })
        });
        await fixture.service.connectSignaler();

        const result = await fixture.receive(offer());

        expect(result).toBe('retry');
        expect(runtime.createdConnections).toHaveLength(0);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(0);
    });

    it('applies outbound denial to every public creation entry and inbound offers', async () => {
        const fixture = createFixture(budgetInput(), {
            ...UNGATED_TEST_PEER_ADMISSION,
            decideOutbound: () => ({ decision: 'deny', reason: 'not-desired' })
        });
        expect(fixture.service.ensurePeerConnectionStarted('z-peer').left).toMatchObject({ kind: 'dial-denied', reason: 'not-desired' });
        expect(await fixture.service.ensurePeerLaneOpen('z-peer')).toMatchObject({ status: 'connect-failed' });
        expect((await fixture.service.acceptPeerIfAbsent('z-peer', offer())).left).toMatchObject({ kind: 'dial-denied' });
        await fixture.service.connectSignaler();
        await fixture.receive(offer());
        expect(runtime.createdConnections).toHaveLength(0);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(0);
    });

    it('fails closed when an admission policy throws', async () => {
        let policiesThrow: 'outbound' | 'inbound' = 'outbound';
        const fixture = createFixture(budgetInput(), {
            ...UNGATED_TEST_PEER_ADMISSION,
            decideInbound: () => {
                if (policiesThrow === 'inbound') {
                    throw 'policy failure';
                }
                return 'allow';
            },
            decideOutbound: () => {
                if (policiesThrow === 'outbound') {
                    throw 'policy failure';
                }
                return 'allow';
            }
        });
        expect(fixture.service.ensurePeerConnectionStarted('z-peer').left).toMatchObject({ kind: 'dial-denied', reason: 'policy-error' });
        policiesThrow = 'inbound';
        await fixture.service.connectSignaler();
        await fixture.receive(offer());
        expect(runtime.createdConnections).toHaveLength(0);
    });

    it('retains an existing peer and handles its real signaling after policies deny new peers', async () => {
        let creationAllowed = true;
        const fixture = createFixture(createInput(), {
            ...UNGATED_TEST_PEER_ADMISSION,
            decideInbound: () => creationAllowed,
            decideOutbound: () => creationAllowed
        });
        const first = fixture.service.ensurePeerConnectionStarted('z-peer').right?.peer;
        fixture.nativePeer('z-peer').setConnected();
        creationAllowed = false;
        expect(fixture.service.ensurePeerConnectionStarted('z-peer').right?.peer).toBe(first);
        await fixture.service.connectSignaler();
        await fixture.receive(offer());
        expect(fixture.nativePeer('z-peer').receivedDescriptions).toHaveLength(1);
        await fixture.receive(offer('new-peer'));
        expect(runtime.createdConnections).toHaveLength(1);
    });

    it.each(['failed', 'reset'] as const)('denies replacement of a %s native peer without consuming another attempt', async (state) => {
        let dialsAllowed = true;
        const fixture = createFixture(budgetInput(), {
            ...UNGATED_TEST_PEER_ADMISSION,
            decideOutbound: () => dialsAllowed ? 'allow' : { decision: 'deny', reason: 'stage-layout-mismatch' }
        });
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        makeNativePeerUnusable(fixture, state);
        dialsAllowed = false;

        expect(fixture.service.ensurePeerConnectionStarted('z-peer').left).toMatchObject({ kind: 'dial-denied', reason: 'stage-layout-mismatch' });
        expect(await fixture.service.ensurePeerLaneOpen('z-peer')).toMatchObject({ status: 'connect-failed' });
        expect((await fixture.service.acceptPeerIfAbsent('z-peer', offer())).left).toMatchObject({ kind: 'dial-denied' });

        expect(runtime.createdConnections).toHaveLength(1);
        expect(fixture.service.knownPeerIds()).toEqual([]);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(1);
        expect(fixture.service.peerConnectionAttemptDiagnostics('z-peer')?.attempts).toBe(1);
    });

    it.each(
        [
            ['failed', 'inbound'],
            ['reset', 'inbound'],
            ['failed', 'outbound'],
            ['reset', 'outbound']
        ] as const
    )('applies current %s-native %s admission to incoming offers', async (state, policy) => {
        let deniedPolicy: typeof policy | 'none' = 'none';
        const fixture = createFixture(budgetInput(), {
            ...UNGATED_TEST_PEER_ADMISSION,
            decideInbound: () => deniedPolicy !== 'inbound',
            decideOutbound: () => deniedPolicy !== 'outbound'
        });
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        const native = fixture.nativePeer('z-peer');
        makeNativePeerUnusable(fixture, state);
        deniedPolicy = policy;
        await fixture.service.connectSignaler();

        await fixture.receive(offer());

        expect(runtime.createdConnections).toHaveLength(1);
        expect(native.receivedDescriptions).toEqual([]);
        expect(fixture.service.knownPeerIds()).toEqual([]);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(1);
    });

    it.each(['failed', 'reset'] as const)('counts replacement of an admitted %s native peer as another establishment attempt', (state) => {
        const fixture = createFixture(budgetInput());
        const original = fixture.service.ensurePeerConnectionStarted('z-peer', true).right?.peer;
        makeNativePeerUnusable(fixture, state);

        const replacement = fixture.service.ensurePeerConnectionStarted('z-peer', true).right;

        expect(replacement?.peer.peerId).toBe('z-peer');
        expect(replacement?.outcome).toBe('setup-started');
        expect(replacement?.peer).not.toBe(original);
        expect(runtime.createdConnections).toHaveLength(2);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(2);
        expect(fixture.service.peerConnectionAttemptDiagnostics('z-peer')?.attempts).toBe(2);
        expect(runtime.createdConnections[0].connectionState).toBe('closed');
        makeNativePeerUnusable(fixture, state);
        expect(fixture.service.ensurePeerConnectionStarted('z-peer').left).toMatchObject({ kind: 'connect-exhausted' });
        expect(runtime.createdConnections).toHaveLength(2);
    });

    it('replaces an admitted failed inbound peer within the same connection limit', async () => {
        const fixture = createFixture({ ...budgetInput(), maxPeerConnections: 1 });
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        makeNativePeerUnusable(fixture, 'failed');
        await fixture.service.connectSignaler();

        await fixture.receive(offer());

        expect(runtime.createdConnections).toHaveLength(2);
        expect(fixture.nativePeer('z-peer').receivedDescriptions).toEqual([{ type: 'offer', sdp: 'private-offer-sdp' }]);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(2);
    });

    it.each(['new', 'connecting'] as const)('reuses a %s native peer after new creation is denied', async (state) => {
        let creationAllowed = true;
        const fixture = createFixture(budgetInput(), {
            ...UNGATED_TEST_PEER_ADMISSION,
            decideInbound: () => creationAllowed,
            decideOutbound: () => creationAllowed
        });
        const original = fixture.service.ensurePeerConnectionStarted('z-peer', true).right?.peer;
        const native = fixture.nativePeer('z-peer');
        native.connectionState = state;
        creationAllowed = false;
        await fixture.service.connectSignaler();

        expect(fixture.service.ensurePeerConnectionStarted('z-peer').right?.peer).toBe(original);
        await fixture.receive(offer());

        expect(runtime.createdConnections).toHaveLength(1);
        expect(native.receivedDescriptions).toHaveLength(1);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(1);
    });

    it('caps new inbound peers without blocking established-peer signaling', async () => {
        const fixture = createFixture({ ...createInput(), maxPeerConnections: 1 });
        await fixture.service.connectSignaler();
        await fixture.receive(offer());
        await fixture.receive(offer('another-peer'));
        await fixture.receive(offer('z-peer', 'offer-2'));
        expect(runtime.createdConnections).toHaveLength(1);
        expect(fixture.nativePeer('z-peer').receivedDescriptions).toHaveLength(2);
    });

    it('never lets the peer-cap policy close a peer for an offer the attempt budget will refuse', async () => {
        const fixture = createFixture({ ...budgetInput(), maxPeerConnections: 1 }, {
            ...UNGATED_TEST_PEER_ADMISSION,
            decideInboundAtCap: (_signal, peers) => {
                peers.disconnectPeer('y-peer', {});
                return 'allow';
            },
            wouldAdmitInboundAtCap: () => true
        });
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        makeNativePeerUnusable(fixture, 'failed');
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        makeNativePeerUnusable(fixture, 'failed');
        expect(fixture.service.ensurePeerConnectionStarted('z-peer').left).toMatchObject({ kind: 'connect-exhausted' });
        fixture.service.ensurePeerConnectionStarted('y-peer', true);
        await fixture.service.connectSignaler();

        await fixture.receive(offer());

        expect(fixture.service.readPeer('y-peer')).toBeDefined();
        expect(fixture.service.readPeer('z-peer')).toBeUndefined();
    });

    it('asks an admission written as a class through its own methods, below and at the cap', async () => {
        const admission = new RecordingPeerAdmission();
        const fixture = createFixture({ ...createInput(), maxPeerConnections: 1 }, admission);
        await fixture.service.connectSignaler();

        await fixture.receive(offer());
        await fixture.receive(offer('another-peer'));

        expect(admission.askedPeerIds).toEqual(['z-peer', 'another-peer']);
        expect(fixture.service.knownPeerIds()).toEqual(['another-peer']);
    });
});

/** Admits every new peer, making room at a full cap by closing the peer it admitted before. */
class RecordingPeerAdmission implements WebRtcConnectionService.PeerAdmission {
    readonly askedPeerIds: string[] = [];

    decideInbound(signal: WebRtcConnectionService.InboundAdmissionInput): 'allow' {
        this.askedPeerIds.push(signal.peerId);
        return 'allow';
    }

    decideInboundAtCap(
        signal: WebRtcConnectionService.InboundAdmissionInput,
        peers: WebRtcConnectionService.ClosableAdmissionPeers
    ): 'allow' {
        for (const peerId of this.askedPeerIds) {
            peers.disconnectPeer(peerId, {});
        }
        this.askedPeerIds.push(signal.peerId);
        return 'allow';
    }

    wouldAdmitInboundAtCap(): boolean {
        return true;
    }

    decideOfferToKnownPeer(): 'allow' {
        return 'allow';
    }

    decideOutbound(): 'allow' {
        return 'allow';
    }
}

describe('WebRtcConnectionService peer and lane lifecycle', () => {
    it.each([false, true])('reuses the native peer when creation observers ensure it again (deny later dials: %s)', async (denyLaterDials) => {
        let dialsAllowed = true;
        const fixture = createFixture(budgetInput(), { ...UNGATED_TEST_PEER_ADMISSION, decideOutbound: () => dialsAllowed });
        const created: WebRtcConnectionService.Peer[] = [];
        const reentered: (WebRtcConnectionService.Peer | undefined)[] = [];
        const allocationsBeforeCallbacks: number[] = [];
        const opened = vi.fn(async () => {});
        fixture.service.onRtcPeerLifecycleDo('reentrant', {
            onCreated: (peer) => {
                created.push(peer);
                allocationsBeforeCallbacks.push(runtime.createdConnections.length);
                peer.channel.onRtcCallbacksDo('creation-observer', { onOpen: opened });
                if (created.length === 1) {
                    if (denyLaterDials) {
                        dialsAllowed = false;
                    }
                    reentered.push(fixture.service.ensurePeerConnectionStarted(peer.peerId, true).right?.peer);
                }
            },
            onDeleted: () => {}
        });

        const result = fixture.service.ensurePeerConnectionStarted('z-peer', true);

        expect(allocationsBeforeCallbacks).toEqual([1]);
        expect(created).toEqual([result.right?.peer]);
        expect(reentered).toEqual([result.right?.peer]);
        expect(fixture.service.readPeer('z-peer')).toBe(result.right?.peer);
        expect(runtime.createdConnections).toHaveLength(1);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(1);
        const native = fixture.nativePeer('z-peer');
        expect(native.channels).toHaveLength(1);
        await native.channels[0].open();
        expect(opened).toHaveBeenCalledOnce();
    });

    it('does not allocate a replacement after a creation observer resets the peer and closes admission', () => {
        let dialsAllowed = true;
        const fixture = createFixture(budgetInput(), { ...UNGATED_TEST_PEER_ADMISSION, decideOutbound: () => dialsAllowed });
        const denials: string[] = [];
        fixture.service.onRtcPeerLifecycleDo('reset', {
            onCreated: (peer) => {
                peer.connection.reset();
                dialsAllowed = false;
                const result = fixture.service.ensurePeerConnectionStarted(peer.peerId, true);
                if (result.left) {
                    denials.push(result.left.kind);
                }
            },
            onDeleted: () => {}
        });

        const result = fixture.service.ensurePeerConnectionStarted('z-peer', true);

        expect(result.left?.kind).toBe('connect-failed');
        expect(denials).toEqual(['dial-denied']);
        expect(fixture.service.readPeer('z-peer')).toBeUndefined();
        expect(runtime.createdConnections).toHaveLength(1);
        expect(runtime.createdConnections[0].connectionState).toBe('closed');
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(1);
    });

    it('creates a peer once with default politeness and tears down actual native resources', async () => {
        const fixture = createFixture();
        const lifecycle: string[] = [];
        fixture.service.onRtcPeerLifecycleDo('test', {
            onCreated: (peer) => {
                lifecycle.push(`created:${peer.peerId}`);
            },
            onDeleted: (peer) => {
                lifecycle.push(`deleted:${peer.peerId}`);
            }
        });
        const first = fixture.service.ensurePeerConnectionStarted('z-peer');
        expect(Object.hasOwn(first, 'then')).toBe(false);
        expect(fixture.service.ensurePeerConnectionStarted('z-peer').right?.peer).toBe(first.right?.peer);
        const native = fixture.nativePeer('z-peer');
        expect(native.channels).toHaveLength(0);
        const channel = await native.receiveDataChannel('room');
        channel.open();
        native.close();
        expect(fixture.service.knownPeerIds()).toEqual([]);
        expect(channel.readyState).toBe('closed');
        expect(first.right?.peer.connection.status.pc).toBeUndefined();
        expect(first.right?.peer.media.status.state).toBe('Idle');
        expect(lifecycle).toEqual(['created:z-peer', 'deleted:z-peer']);
        expect(fixture.service.removeRtcPeerLifecycleById('test')).toBe(true);
        expect(fixture.service.disconnectPeer('missing')).toBe(false);
    });

    it('completes native teardown and notifies later observers when a deletion observer throws', () => {
        const fixture = createFixture();
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        const native = fixture.nativePeer('z-peer');
        const deleted: string[] = [];
        fixture.service.onRtcPeerLifecycleDo('broken', {
            onCreated: () => {},
            onDeleted: () => {
                throw new Error('observer failed');
            }
        });
        fixture.service.onRtcPeerLifecycleDo('healthy', {
            onCreated: () => {},
            onDeleted: (peer) => {
                deleted.push(peer.peerId);
            }
        });
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

        expect(fixture.service.removePeerIfPresent('z-peer')).toBe(true);

        expect(fixture.service.knownPeerIds()).toEqual([]);
        expect(native.connectionState).toBe('closed');
        expect(deleted).toEqual(['z-peer']);
        expect(logged).toHaveBeenCalledWith('Error calling onRtcPeerLifecycleCallbacks.onDeleted', expect.any(Error));
    });

    it('does not lose a new peer created by a deletion observer', () => {
        const fixture = createFixture();
        const original = fixture.service.ensurePeerConnectionStarted('z-peer', true).right?.peer;
        const native = fixture.nativePeer('z-peer');
        fixture.service.onRtcPeerLifecycleDo('replacement', {
            onCreated: () => {},
            onDeleted: () => {
                fixture.service.removeRtcPeerLifecycleById('replacement');
                fixture.service.ensurePeerConnectionStarted('z-peer', true);
            }
        });

        fixture.service.removePeerIfPresent('z-peer');

        expect(native.connectionState).toBe('closed');
        expect(fixture.service.readPeer('z-peer')?.peerId).toBe('z-peer');
        expect(fixture.service.readPeer('z-peer')).not.toBe(original);
        expect(runtime.createdConnections).toHaveLength(2);
    });

    it('reuses an admitted replacement created while a failed peer is being removed', () => {
        const fixture = createFixture(budgetInput());
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        makeNativePeerUnusable(fixture, 'failed');
        fixture.service.onRtcPeerLifecycleDo('replacement', {
            onCreated: () => {},
            onDeleted: () => {
                fixture.service.removeRtcPeerLifecycleById('replacement');
                fixture.service.ensurePeerConnectionStarted('z-peer', true);
            }
        });

        const replacement = fixture.service.ensurePeerConnectionStarted('z-peer', true);

        expect(replacement.right?.peer).toBe(fixture.service.readPeer('z-peer'));
        expect(runtime.createdConnections).toHaveLength(2);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().consumedCount).toBe(2);
    });

    it('uses session identity for self rejection and independent same-principal peers', async () => {
        const fixture = createFixture({ ...createInput(), sessionId: 'alice-session-a' });
        expect(fixture.service.ensurePeerConnectionStarted('alice-session-a').left).toMatchObject({ kind: 'self' });
        expect(await fixture.service.ensurePeerLaneOpen('alice-session-a')).toMatchObject({ status: 'self' });
        fixture.service.ensurePeerConnectionStarted('alice-session-b');
        fixture.service.ensurePeerConnectionStarted('alice-session-c');
        const removed = fixture.nativePeer('alice-session-b');
        fixture.service.disconnectPeer('alice-session-b');
        expect(removed.connectionState).toBe('closed');
        expect(fixture.service.knownPeerIds()).toEqual(['alice-session-c']);
        expect(fixture.nativePeer('alice-session-c').connectionState).toBe('new');
    });

    it('reconnects only a stale channel on the existing native peer', async () => {
        let creationAllowed = true;
        const fixture = createFixture(createInput(), {
            ...UNGATED_TEST_PEER_ADMISSION,
            decideInbound: () => creationAllowed,
            decideOutbound: () => creationAllowed
        });
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        const native = fixture.nativePeer('z-peer');
        native.setConnected();
        const channel = native.channels[0];
        channel.open();
        await channel.close();
        creationAllowed = false;
        expect(fixture.service.peerIdsWithNoReconnectableLanes()).toEqual([]);
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        expect(runtime.createdConnections).toHaveLength(1);
        expect(native.channels).toHaveLength(2);
        expect(fixture.service.peerIdsWithNoReconnectableLanes()).toEqual(['z-peer']);
    });

    it('dials a fresh native peer on reconnect after the remote side closed its peer', async () => {
        const fixture = createFixture();
        const stale = fixture.service.ensurePeerConnectionStarted('z-peer', true).right?.peer;
        const staleNative = fixture.nativePeer('z-peer');
        staleNative.setConnected();
        await staleNative.channels[0].open();
        await staleNative.channels[0].close();
        staleNative.endSctpAssociation();

        const replacement = fixture.service.ensurePeerConnectionStarted('z-peer', true).right;

        expect(replacement?.peer).not.toBe(stale);
        expect(replacement?.outcome).toBe('setup-started');
        expect(runtime.createdConnections).toHaveLength(2);
        expect(staleNative.connectionState).toBe('closed');
        expect(fixture.nativePeer('z-peer').channels).toHaveLength(1);
    });

    it('replaces a peer whose lanes were reconnected before its association ended', async () => {
        const fixture = createFixture();
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        const staleNative = fixture.nativePeer('z-peer');
        staleNative.setConnected();
        await staleNative.channels[0].open();
        await staleNative.channels[0].close();
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        staleNative.endSctpAssociation();

        expect(fixture.service.activePeerIds()).toEqual([]);
        expect(await fixture.service.ensurePeerLaneOpen('z-peer', 'reliable', { isInitiator: true, timeoutMs: 0 }))
            .toMatchObject({ status: 'timeout' });
        expect(runtime.createdConnections).toHaveLength(2);
        expect(staleNative.connectionState).toBe('closed');
        expect(staleNative.channels).toHaveLength(2);
    });

    describe('a page that came back (D1423)', () => {
        function announcement(peerId: string, connectionGeneration: number): QRtcSignalingMessage {
            return {
                channel: QRtcSignalingChannel.RtcSignal,
                type: QRtcSignalingMsgType.Signal,
                fromId: peerId,
                toId: 'a-self',
                sessionId: peerId,
                token: 'private-peer-token',
                signalType: QRtcSignalingType.IceCandidate,
                connectionGeneration,
                payload: { description: null, candidate: { candidate: '' } }
            };
        }

        /** The offering page's side of a link whose offer the peer's connection of generation 5 answered. */
        async function linkOfferedPeer(fixture: NativeRtcConnectionFixture) {
            fixture.service.ensurePeerConnectionStarted('0-peer');
            const native = fixture.nativePeer('0-peer');
            await native.onnegotiationneeded?.call(native, new Event('negotiationneeded'));
            const sent = fixture.sentSignals.find(({ signalType }) => signalType === 'Offer');
            await fixture.receive({
                ...announcement('0-peer', 5),
                signalType: QRtcSignalingType.Answer,
                offerId: sent?.signalType === 'Offer' ? sent.offerId : '',
                payload: { description: { type: 'answer', sdp: 'private-answer-sdp' }, candidate: null }
            });
            native.setConnected();
            return native;
        }

        it('says so once for each connection it dials as the page that gives way', async () => {
            const { service, sentSignals } = createFixture();
            service.ensurePeerConnectionStarted('z-peer');
            service.ensurePeerConnectionStarted('z-peer');
            await vi.waitFor(() => expect(sentSignals).toHaveLength(1));
            service.disconnectPeer('z-peer');
            service.ensurePeerConnectionStarted('z-peer');
            await vi.waitFor(() => expect(sentSignals).toHaveLength(2));

            const [first, second] = sentSignals;
            expect(sentSignals.map(({ signalType }) => signalType)).toEqual(['IceCandidate', 'IceCandidate']);
            expect(second.connectionGeneration).toBeGreaterThan(first.connectionGeneration);
        });

        it('says nothing when an offer started its connection, for the offering page knows of it', async () => {
            const fixture = createFixture();
            await fixture.service.connectSignaler();
            await fixture.receive(offer());

            expect(fixture.sentSignals.map(({ signalType }) => signalType)).toEqual(['Answer']);
        });

        it('says nothing when it dials as the page that offers', async () => {
            const { service, sentSignals } = createFixture();
            service.ensurePeerConnectionStarted('0-peer');
            await Promise.resolve();

            expect(sentSignals.filter(({ signalType }) => signalType === 'IceCandidate')).toEqual([]);
        });

        it('is dialled again at once by the page that stayed, on a fresh connection', async () => {
            const fixture = createFixture();
            await fixture.service.connectSignaler();
            const native = await linkOfferedPeer(fixture);
            fixture.service.onRtcPeerLifecycleDo('redial', {
                onCreated: () => {},
                onDeleted: () => {
                    fixture.service.removeRtcPeerLifecycleById('redial');
                    fixture.service.ensurePeerConnectionStarted('0-peer');
                }
            });
            await fixture.receive(announcement('0-peer', 9));

            expect(native.connectionState).toBe('closed');
            expect(runtime.createdConnections).toHaveLength(2);
            await fixture.receive(announcement('0-peer', 8));
            await fixture.receive(announcement('0-peer', 9));
            expect(runtime.createdConnections).toHaveLength(2);
        });
    });

    describe('an association that reads closed below an open channel (D1421)', () => {
        const REALTIME_LANE = { id: 'realtime', label: 'rtc-realtime' };

        async function openMisreadLink() {
            const fixture = createFixture({ ...createInput(), dataChannelLanes: [REALTIME_LANE] });
            const peer = fixture.service.ensurePeerConnectionStarted('z-peer', true).right?.peer;
            const native = fixture.nativePeer('z-peer');
            native.setConnected();
            native.endSctpAssociation();
            for (const channel of native.channels) {
                await channel.open();
            }
            return { fixture, peer, native };
        }

        it('keeps the peer active and ready, and dials no other one', async () => {
            const { fixture, peer, native } = await openMisreadLink();

            expect(fixture.service.activePeerIds()).toEqual(['z-peer']);
            expect(fixture.service.readyPeerIdsForLane()).toEqual(['z-peer']);
            expect(fixture.service.peerIdsWithNoReconnectableLanes()).toEqual(['z-peer']);
            expect(fixture.service.ensurePeerConnectionStarted('z-peer', true).right?.peer).toBe(peer);
            expect(await fixture.service.ensurePeerLaneOpen('z-peer', 'realtime', { timeoutMs: 0 }))
                .toMatchObject({ status: 'open' });
            expect(runtime.createdConnections).toEqual([native]);
        });

        it('keeps the peer while one lane is open and reconnects the closed one on it', async () => {
            const { fixture, native } = await openMisreadLink();
            await native.channels[0].close();

            expect(fixture.service.activePeerIds()).toEqual(['z-peer']);
            expect(fixture.service.readyPeerIdsForLane()).toEqual([]);
            expect(fixture.service.readyPeerIdsForLane('realtime')).toEqual(['z-peer']);
            fixture.service.ensurePeerConnectionStarted('z-peer', true);
            expect(native.channels.map(({ label }) => label)).toEqual(['room', 'rtc-realtime', 'room']);
            expect(runtime.createdConnections).toEqual([native]);
        });

        it('reads the peer as down once its last channel closed', async () => {
            const { fixture, native } = await openMisreadLink();
            for (const channel of native.channels) {
                channel.readyState = 'closing';
            }
            expect(fixture.service.activePeerIds()).toEqual([]);
            for (const channel of [...native.channels]) {
                await channel.close();
            }

            expect(fixture.service.activePeerIds()).toEqual([]);
            fixture.service.ensurePeerConnectionStarted('z-peer', true);
            expect(runtime.createdConnections).toHaveLength(2);
        });

        it.each(['disconnected', 'failed', 'closed'] as const)(
            'reads the peer as down when its connection is %s, whatever its channels say',
            async (connectionState) => {
                const { fixture, native } = await openMisreadLink();
                native.connectionState = connectionState;

                expect(native.channels.map(({ readyState }) => readyState)).toEqual(['open', 'open']);
                expect(fixture.service.activePeerIds()).toEqual([]);
                expect(fixture.service.readyPeerIdsForLane()).toEqual([]);
            }
        );
    });

    it('separates known, active, reconciled and ready lanes with reliable and realtime configuration', async () => {
        const fixture = createFixture({
            ...createInput(),
            dataChannelLanes: [{
                id: 'realtime',
                label: 'rtc-realtime',
                init: { ordered: false, maxRetransmits: 0 },
                binaryType: 'arraybuffer',
                flowControl: { highWatermarkBytes: 1024, lowWatermarkBytes: 256, overflow: 'replace-by-key', maxQueueItems: 8 }
            }]
        });
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        const native = fixture.nativePeer('z-peer');
        expect(native.channels.map((channel) => channel.label)).toEqual(['room', 'rtc-realtime']);
        expect(native.channels[1]).toMatchObject({ ordered: false, maxRetransmits: 0, binaryType: 'arraybuffer' });
        expect(fixture.service.knownPeerIds()).toEqual(['z-peer']);
        expect(fixture.service.activePeerIds()).toEqual(['z-peer']);
        expect(fixture.service.readyPeerIdsForLane()).toEqual([]);
        native.channels[0].open();
        await native.channels[1].close();
        expect(fixture.service.readyPeerIdsForLane()).toEqual(['z-peer']);
        expect(fixture.service.readyPeerIdsForLane('realtime')).toEqual([]);
        expect(fixture.service.peerIdsWithNoReconnectableLanes()).toEqual([]);
        expect(fixture.service.readAllPeerHealth()).toMatchObject([{
            peerId: 'z-peer',
            channels: [
                { laneId: 'reliable', channel: { readyState: 'open' } },
                { laneId: 'realtime', channel: { state: 'Closed' } }
            ]
        }]);
    });

    it('waits for the requested native lane to open', async () => {
        const fixture = createFixture();
        const pending = fixture.service.ensurePeerLaneOpen('z-peer', 'reliable', { isInitiator: true, timeoutMs: 100 });
        await Promise.resolve();
        fixture.nativePeer('z-peer').channels[0].open();
        expect(await pending).toMatchObject({ status: 'open', peerId: 'z-peer', laneId: 'reliable', channel: fixture.service.readPeerChannel('z-peer') });
    });

    it('reports missing lanes and bounded timeout without removing the peer by default', async () => {
        vi.useFakeTimers();
        const fixture = createFixture();
        expect(await fixture.service.ensurePeerLaneOpen('z-peer', 'missing')).toMatchObject({ status: 'no-lane' });
        const pending = fixture.service.ensurePeerLaneOpen('z-peer', 'reliable', { timeoutMs: 25 });
        await vi.advanceTimersByTimeAsync(25);
        expect(await pending).toMatchObject({ status: 'timeout' });
        expect(fixture.service.knownPeerIds()).toEqual(['z-peer']);
    });

    it('removes native resources when explicit lane timeout cleanup is requested', async () => {
        vi.useFakeTimers();
        const fixture = createFixture();
        const pending = fixture.service.ensurePeerLaneOpen('z-peer', 'reliable', { timeoutMs: 25, cleanupOnFailure: true });
        await Promise.resolve();
        const native = fixture.nativePeer('z-peer');
        await vi.advanceTimersByTimeAsync(25);
        expect(await pending).toMatchObject({ status: 'timeout' });
        expect(native.connectionState).toBe('closed');
        expect(fixture.service.knownPeerIds()).toEqual([]);
    });

    it('preserves the replacement when the original lane wait settles after removal', async () => {
        vi.useFakeTimers();
        const fixture = createFixture(budgetInput());
        const pending = fixture.service.ensurePeerLaneOpen('z-peer', 'reliable', {
            isInitiator: true,
            timeoutMs: 25,
            cleanupOnFailure: true
        });
        await Promise.resolve();
        const original = fixture.service.readPeer('z-peer');
        const originalNative = fixture.nativePeer('z-peer');
        expect(original).toBeDefined();

        fixture.service.removePeerIfPresent('z-peer', { resetAttemptBudget: false });
        const replacement = fixture.service.ensurePeerConnectionStarted('z-peer', true).right?.peer;
        const replacementNative = fixture.nativePeer('z-peer');
        await vi.advanceTimersByTimeAsync(25);
        const result = await pending;

        expect(result).toMatchObject({ status: 'timeout', peerId: 'z-peer', laneId: 'reliable' });
        expect(result.peer).toBe(original);
        expect(originalNative.connectionState).toBe('closed');
        expect(fixture.service.knownPeerIds()).toContain('z-peer');
        expect(fixture.service.readPeer('z-peer')).toBe(replacement);
        expect(replacementNative.connectionState).toBe('new');
        expect(fixture.service.peerConnectionAttemptDiagnostics('z-peer')?.attempts).toBe(2);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics()).toMatchObject({
            consumedCount: 2,
            resetOnRemovalCount: 0
        });
    });

    it('goes on with the replacement when the connection it waits on closes', async () => {
        vi.useFakeTimers();
        const fixture = createFixture();
        const pending = fixture.service.ensurePeerLaneOpen('z-peer', 'reliable', { isInitiator: true, timeoutMs: 100 });
        await vi.advanceTimersByTimeAsync(40);
        const original = fixture.nativePeer('z-peer');
        await original.closeRemotely();
        await vi.advanceTimersByTimeAsync(40);
        const replacement = fixture.nativePeer('z-peer');
        expect(replacement).not.toBe(original);
        await replacement.channels[0].open();

        expect(await pending).toMatchObject({
            status: 'open',
            peer: fixture.service.readPeer('z-peer'),
            channel: fixture.service.readPeerChannel('z-peer')
        });
    });

    it('spends one budget over the connection and its replacement, and only then reports a timeout', async () => {
        vi.useFakeTimers();
        const fixture = createFixture();
        let settledAtMs: number | undefined;
        const startedAtMs = Date.now();
        const pending = fixture.service.ensurePeerLaneOpen('z-peer', 'reliable', { isInitiator: true, timeoutMs: 100 });
        void pending.then(() => {
            settledAtMs = Date.now() - startedAtMs;
        });
        await vi.advanceTimersByTimeAsync(60);
        await fixture.nativePeer('z-peer').closeRemotely();
        await vi.advanceTimersByTimeAsync(200);

        expect(await pending).toMatchObject({ status: 'timeout' });
        expect(settledAtMs).toBe(100);
        expect(runtime.createdConnections).toHaveLength(2);
    });

    it('ends as closed, and dials nothing, when the peer is disconnected on purpose', async () => {
        vi.useFakeTimers();
        const fixture = createFixture();
        const pending = fixture.service.ensurePeerLaneOpen('z-peer', 'reliable', { isInitiator: true, timeoutMs: 100 });
        await vi.advanceTimersByTimeAsync(40);
        fixture.service.disconnectPeer('z-peer');

        expect(await pending).toMatchObject({ status: 'closed' });
        expect(fixture.service.knownPeerIds()).toEqual([]);
        expect(runtime.createdConnections).toHaveLength(1);
    });

    it('ends when no room wants the peer any more once its connection closes', async () => {
        vi.useFakeTimers();
        let decision: 'allow' | 'deny' = 'allow';
        const fixture = createFixture(createInput(), { ...UNGATED_TEST_PEER_ADMISSION, decideOutbound: () => decision });
        const pending = fixture.service.ensurePeerLaneOpen('z-peer', 'reliable', { isInitiator: true, timeoutMs: 100 });
        await vi.advanceTimersByTimeAsync(40);
        decision = 'deny';
        await fixture.nativePeer('z-peer').closeRemotely();

        expect(await pending).toMatchObject({ status: 'connect-failed' });
        expect(runtime.createdConnections).toHaveLength(1);
    });

    it('ends when the connection attempts are used up within its budget', async () => {
        vi.useFakeTimers();
        const fixture = createFixture(budgetInput());
        const pending = fixture.service.ensurePeerLaneOpen('z-peer', 'reliable', { isInitiator: true, timeoutMs: 1_000 });
        await vi.advanceTimersByTimeAsync(10);
        await fixture.nativePeer('z-peer').closeRemotely();
        await vi.advanceTimersByTimeAsync(10);
        await fixture.nativePeer('z-peer').closeRemotely();

        expect(await pending).toMatchObject({ status: 'exhausted' });
        expect(runtime.createdConnections).toHaveLength(2);
    });

    it('cleans up the connection it dialled in place of one that closed', async () => {
        vi.useFakeTimers();
        const fixture = createFixture();
        const pending = fixture.service.ensurePeerLaneOpen('z-peer', 'reliable', { timeoutMs: 25, cleanupOnFailure: true });
        await vi.advanceTimersByTimeAsync(5);
        await fixture.nativePeer('z-peer').closeRemotely();
        await vi.advanceTimersByTimeAsync(25);

        expect(await pending).toMatchObject({ status: 'timeout' });
        expect(runtime.createdConnections).toHaveLength(2);
        expect(fixture.service.knownPeerIds()).toEqual([]);
    });

    it('cancels an actual lane wait and prevents creation when already aborted', async () => {
        const fixture = createFixture();
        const controller = new AbortController();
        const pending = fixture.service.ensurePeerLaneOpen('z-peer', 'reliable', { signal: controller.signal, timeoutMs: 100 });
        await Promise.resolve();
        controller.abort(new Error('stop waiting'));
        expect(await pending).toMatchObject({ status: 'aborted' });
        expect(await fixture.service.ensurePeerLaneOpen('other-peer', 'reliable', { signal: controller.signal })).toMatchObject({ status: 'aborted' });
        expect(runtime.createdConnections).toHaveLength(1);
    });
});

describe('WebRtcConnectionService establishment attempts', () => {
    it('preserves the replacement admitted by an original peer timeout listener', async () => {
        vi.useFakeTimers();
        const fixture = createFixture(budgetInput());
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        const originalNative = fixture.nativePeer('z-peer');
        let replacement: WebRtcConnectionService.Peer | undefined;
        let replacementNative: RTCPeerConnection | undefined;
        fixture.service.onRtcPeerLifecycleDo('timeout-replacement', {
            onCreated: () => {},
            onDeleted: () => {},
            onConnectTimeout: (peer) => {
                fixture.service.removeRtcPeerLifecycleById('timeout-replacement');
                fixture.service.removePeerIfPresent(peer.peerId, { resetAttemptBudget: false });
                replacement = fixture.service.ensurePeerConnectionStarted(peer.peerId, true).right?.peer;
                replacementNative = fixture.nativePeer(peer.peerId);
            }
        });

        await vi.advanceTimersByTimeAsync(50);

        expect(originalNative.connectionState).toBe('closed');
        expect(replacement).toBeDefined();
        expect(fixture.service.knownPeerIds()).toContain('z-peer');
        expect(fixture.service.readPeer('z-peer')).toBe(replacement);
        expect(replacementNative?.connectionState).toBe('new');
        expect(fixture.service.peerConnectionAttemptDiagnostics('z-peer')?.attempts).toBe(2);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics()).toMatchObject({
            consumedCount: 2,
            resetOnRemovalCount: 0
        });
        await vi.advanceTimersByTimeAsync(49);
        expect(fixture.service.readPeer('z-peer')).toBe(replacement);
        expect(replacementNative?.connectionState).toBe('new');
        await vi.advanceTimersByTimeAsync(1);
        expect(fixture.service.readPeer('z-peer')).toBeUndefined();
        expect(replacementNative?.connectionState).toBe('closed');
        expect(fixture.service.ensurePeerConnectionStarted('z-peer').left).toMatchObject({
            kind: 'connect-exhausted',
            event: { attempts: 2 }
        });
    });

    it('expires stalled peers, exhausts attempts once, and permits retry only after cooldown', async () => {
        vi.useFakeTimers();
        const fixture = createFixture(budgetInput());
        const events: string[] = [];
        fixture.service.onRtcPeerLifecycleDo('test', {
            onCreated: () => {},
            onDeleted: () => {},
            onConnectTimeout: (peer) => {
                events.push(`timeout:${peer.peerId}`);
            },
            onConnectExhausted: (event) => {
                events.push(`exhausted:${event.attempts}`);
            }
        });
        fixture.service.ensurePeerConnectionStarted('z-peer');
        const first = fixture.nativePeer('z-peer');
        await vi.advanceTimersByTimeAsync(50);
        expect(first.connectionState).toBe('closed');
        expect(fixture.service.inFlightPeerIds()).toEqual([]);
        fixture.service.ensurePeerConnectionStarted('z-peer');
        await vi.advanceTimersByTimeAsync(50);
        expect(fixture.service.ensurePeerConnectionStarted('z-peer').left).toMatchObject({ kind: 'connect-exhausted', event: { attempts: 2 } });
        await vi.advanceTimersByTimeAsync(29);
        expect(fixture.service.ensurePeerConnectionStarted('z-peer').left?.kind).toBe('connect-exhausted');
        expect(events).toEqual(['timeout:z-peer', 'timeout:z-peer', 'exhausted:2']);
        await vi.advanceTimersByTimeAsync(1);
        expect(fixture.service.ensurePeerConnectionStarted('z-peer').right?.peer.peerId).toBe('z-peer');
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics()).toEqual({
            consumedCount: 3,
            exhaustedCount: 1,
            cooldownExpiredClearCount: 1,
            resetOnSuccessCount: 0,
            resetOnRemovalCount: 0
        });
        fixture.service.disconnectPeer('z-peer');
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().resetOnRemovalCount).toBe(1);
    });

    it('clears both establishment watchdog and attempt history when the actual lane opens', async () => {
        vi.useFakeTimers();
        const fixture = createFixture(budgetInput());
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        expect(fixture.service.peerConnectionAttemptDiagnostics('z-peer')).toMatchObject({ attempts: 1 });
        fixture.nativePeer('z-peer').channels[0].open();
        expect(fixture.service.peerConnectionAttemptDiagnostics('z-peer')).toBeUndefined();
        await vi.advanceTimersByTimeAsync(50);
        expect(fixture.service.knownPeerIds()).toEqual(['z-peer']);
        expect(fixture.service.readPeerConnectionAttemptBudgetDiagnostics().resetOnSuccessCount).toBe(1);
    });
});

describe('WebRtcConnectionService injected epoch clock', () => {
    it('uses the injected epoch clock', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(900_000);
        let selectedEpochMs = 1_000;
        await withClockService(
            {
                ...createInput(),
                peerConnectionAttemptBudget: { enabled: true, maxAttempts: 10, maxTotalDurationMs: 1_000, cooldownMs: 30 }
            },
            () => selectedEpochMs,
            async (service) => {
                const established: WebRtcConnectionService.PeerSetupEstablished[] = [];
                service.onRtcPeerLifecycleDo('clock-established', {
                    onCreated: () => {},
                    onDeleted: () => {},
                    onEstablished: (_peer, setup) => established.push(setup)
                });

                expect(service.ensurePeerConnectionStarted('z-peer', true).right?.outcome).toBe('setup-started');
                expect(service.inFlightPeerIds()).toEqual(['z-peer']);
                expect(service.peerConnectionAttemptDiagnostics('z-peer')).toMatchObject({
                    attempts: 1,
                    firstAttemptAtEpochMs: 1_000,
                    lastAttemptAtEpochMs: 1_000
                });
                expect(runtime.createdConnections).toHaveLength(1);
                const native = runtime.createdConnections[0];
                selectedEpochMs = 1_250;
                native.setConnected();
                expect(established).toEqual([
                    { phase: 'established', peerId: 'z-peer', startedAtEpochMs: 1_000, establishedAtEpochMs: 1_250 }
                ]);
                expect(service.inFlightPeerIds()).toEqual([]);

                selectedEpochMs = 1_900;
                await native.channels[0].open();
                expect(established).toEqual([
                    { phase: 'established', peerId: 'z-peer', startedAtEpochMs: 1_000, establishedAtEpochMs: 1_250 }
                ]);
                expect(service.readPeerConnectionAttemptBudgetDiagnostics().resetOnSuccessCount).toBe(1);
            }
        );
    });

    it('budgets attempts in the injected epoch clock', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(900_000);
        let selectedEpochMs = 1_000;
        await withClockService(
            {
                ...createInput(),
                peerEstablishmentTimeout: { enabled: false, timeoutMs: 50 },
                peerConnectionAttemptBudget: { enabled: true, maxAttempts: 10, maxTotalDurationMs: 100, cooldownMs: 30 }
            },
            () => selectedEpochMs,
            (service) => {
                const exhausted: WebRtcConnectionService.PeerConnectionAttemptExhaustedEvent[] = [];
                service.onRtcPeerLifecycleDo('clock-budget', {
                    onCreated: () => {},
                    onDeleted: () => {},
                    onConnectExhausted: (event) => exhausted.push(event)
                });
                expect(service.ensurePeerConnectionStarted('z-peer', true).right?.outcome).toBe('setup-started');
                selectedEpochMs = 1_099;
                service.removePeerIfPresent('z-peer', { resetAttemptBudget: false });
                expect(service.ensurePeerConnectionStarted('z-peer', true).right?.outcome).toBe('setup-started');
                service.removePeerIfPresent('z-peer', { resetAttemptBudget: false });

                selectedEpochMs = 1_100;
                const refused = service.ensurePeerConnectionStarted('z-peer', true);
                expect(refused.left).toMatchObject({
                    kind: 'connect-exhausted',
                    peerId: 'z-peer',
                    event: {
                        reason: 'peer-connection-attempt-budget-exhausted',
                        attempts: 2,
                        firstAttemptAtEpochMs: 1_000,
                        lastAttemptAtEpochMs: 1_099,
                        exhaustedAtEpochMs: 1_100,
                        retryAfterEpochMs: 1_130,
                        maxAttempts: 10,
                        maxTotalDurationMs: 100,
                        cooldownMs: 30
                    }
                });
                if (refused.left?.kind !== 'connect-exhausted') {
                    throw new Error('Expected the duration-limited admission refusal');
                }
                expect(refused.left.error).toBeInstanceOf(Error);
                expect(refused.left.error.message).toBe('rtc-connect-attempt-budget-exhausted');
                expect(exhausted).toMatchObject([{
                    peerId: 'z-peer',
                    reason: 'peer-connection-attempt-budget-exhausted',
                    attempts: 2,
                    firstAttemptAtEpochMs: 1_000,
                    lastAttemptAtEpochMs: 1_099,
                    exhaustedAtEpochMs: 1_100,
                    retryAfterEpochMs: 1_130
                }]);
                expect(service.peerConnectionAttemptDiagnostics('z-peer')).toMatchObject({
                    attempts: 2,
                    firstAttemptAtEpochMs: 1_000,
                    lastAttemptAtEpochMs: 1_099,
                    exhaustedAtEpochMs: 1_100,
                    retryAfterEpochMs: 1_130
                });
                expect(runtime.createdConnections).toHaveLength(2);
                expect(runtime.createdConnections.map((native) => native.connectionState)).toEqual(['closed', 'closed']);
                expect(service.knownPeerIds()).toEqual([]);

                selectedEpochMs = 1_129;
                expect(service.ensurePeerConnectionStarted('z-peer', true).left).toMatchObject({
                    kind: 'connect-exhausted',
                    event: { exhaustedAtEpochMs: 1_100, retryAfterEpochMs: 1_130 }
                });
                expect(exhausted).toHaveLength(1);
                expect(runtime.createdConnections).toHaveLength(2);
                selectedEpochMs = 1_130;
                expect(service.ensurePeerConnectionStarted('z-peer', true).right?.outcome).toBe('setup-started');
                expect(runtime.createdConnections).toHaveLength(3);
                expect(runtime.createdConnections[2].connectionState).toBe('new');
                expect(service.peerConnectionAttemptDiagnostics('z-peer')).toMatchObject({
                    attempts: 1,
                    firstAttemptAtEpochMs: 1_130,
                    lastAttemptAtEpochMs: 1_130
                });
                expect(service.readPeerConnectionAttemptBudgetDiagnostics()).toEqual({
                    consumedCount: 3,
                    exhaustedCount: 1,
                    cooldownExpiredClearCount: 1,
                    resetOnSuccessCount: 0,
                    resetOnRemovalCount: 0
                });
            }
        );
    });

    it('associates timeout events with the injected epoch clock', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(900_000);
        let selectedEpochMs = 7_000;
        await withClockService(
            {
                ...createInput(),
                peerEstablishmentTimeout: { enabled: true, timeoutMs: 50 },
                peerConnectionAttemptBudget: { enabled: true, maxAttempts: 10, maxTotalDurationMs: 10_000, cooldownMs: 30 }
            },
            () => selectedEpochMs,
            async (service) => {
                const firstEvents: WebRtcConnectionService.PeerEstablishmentTimeoutEvent[] = [];
                const secondEvents: WebRtcConnectionService.PeerEstablishmentTimeoutEvent[] = [];
                const observedPeers: WebRtcConnectionService.Peer[] = [];
                const established: WebRtcConnectionService.PeerSetupEstablished[] = [];
                const original = service.ensurePeerConnectionStarted('z-peer', true).right?.peer;
                expect(original).toBeDefined();
                let replacement: WebRtcConnectionService.Peer | undefined;
                service.onRtcPeerLifecycleDo('clock-replacement', {
                    onCreated: () => {},
                    onDeleted: () => {},
                    onConnectTimeout: (peer, event) => {
                        firstEvents.push(event);
                        service.removeRtcPeerLifecycleById('clock-replacement');
                        selectedEpochMs = 9_000;
                        service.removePeerIfPresent(peer.peerId, { resetAttemptBudget: false });
                        replacement = service.ensurePeerConnectionStarted(peer.peerId, true).right?.peer;
                    }
                });
                service.onRtcPeerLifecycleDo('clock-timeout-observer', {
                    onCreated: () => {},
                    onDeleted: () => {},
                    onConnectTimeout: (peer, event) => {
                        observedPeers.push(peer);
                        secondEvents.push(event);
                    },
                    onEstablished: (_peer, setup) => established.push(setup)
                });

                selectedEpochMs = 7_080;
                await vi.advanceTimersByTimeAsync(50);

                expect(firstEvents).toEqual([{
                    peerId: 'z-peer',
                    timeoutMs: 50,
                    startedAtEpochMs: 7_000,
                    timedOutAtEpochMs: 7_080,
                    reason: 'peer-establishment-timeout'
                }]);
                expect(secondEvents).toEqual([{
                    peerId: 'z-peer',
                    timeoutMs: 50,
                    startedAtEpochMs: 7_000,
                    timedOutAtEpochMs: 7_080,
                    reason: 'peer-establishment-timeout'
                }]);
                expect(observedPeers).toEqual([original]);
                expect(replacement).toBeDefined();
                expect(service.readPeer('z-peer')).toBe(replacement);
                expect(runtime.createdConnections).toHaveLength(2);
                expect(runtime.createdConnections[0].connectionState).toBe('closed');
                expect(runtime.createdConnections[1].connectionState).toBe('new');
                runtime.createdConnections[1].setConnected();
                expect(established).toEqual([
                    { phase: 'established', peerId: 'z-peer', startedAtEpochMs: 9_000, establishedAtEpochMs: 9_000 }
                ]);
                expect(service.readPeer('z-peer')).toBe(replacement);
            }
        );
    });

    it('stamps each new connection to a peer with a rising connection generation, whatever the clock does', async () => {
        let selectedEpochMs = 0;
        await withClockService(createInput(), () => selectedEpochMs, async (service, sentSignals) => {
            for (const epochMs of [5_000, 4_000, 4_000, 6_000.5]) {
                selectedEpochMs = epochMs;
                service.removePeerIfPresent('z-peer');
                expect(service.ensurePeerConnectionStarted('z-peer', true).right?.outcome).toBe('setup-started');
                const native = runtime.createdConnections[runtime.createdConnections.length - 1];
                await native.onnegotiationneeded?.call(native, new Event('negotiationneeded'));
            }
            const current = runtime.createdConnections[runtime.createdConnections.length - 1];
            const lastOfferId = sentOffers(sentSignals).at(-1)?.offerId ?? 'missing-offer';
            await service.readPeer('z-peer')?.connection.receiveSignal({
                signalType: QRtcSignalingType.Answer,
                connectionGeneration: 1,
                offerId: lastOfferId,
                payload: { description: { type: 'answer', sdp: 'answer-sdp' }, candidate: null }
            });
            current.restartIce();
            await current.onnegotiationneeded?.call(current, new Event('negotiationneeded'));

            expect(sentOffers(sentSignals).map((sent) => [sent.offerId, sent.connectionGeneration])).toEqual([
                ['offer-1', FIRST_CONNECTION_GENERATION],
                ['offer-2', FIRST_CONNECTION_GENERATION + 1],
                ['offer-3', FIRST_CONNECTION_GENERATION + 2],
                ['offer-4', FIRST_CONNECTION_GENERATION + 3],
                ['offer-5', FIRST_CONNECTION_GENERATION + 3]
            ]);
        });
    });
});

function sentOffers(
    sentSignals: readonly QRtcSignalingMessage[]
): readonly Extract<QRtcSignalingMessage, { signalType: typeof QRtcSignalingType.Offer; }>[] {
    return sentSignals.filter((
        signal
    ): signal is Extract<QRtcSignalingMessage, { signalType: typeof QRtcSignalingType.Offer; }> => signal.signalType === QRtcSignalingType.Offer);
}

async function withClockService(
    input: WebRtcConnectionService.InputDto,
    nowEpochMs: () => number,
    exercise: (service: WebRtcConnectionService, sentSignals: readonly QRtcSignalingMessage[]) => void | Promise<void>
): Promise<void> {
    const sentSignals: QRtcSignalingMessage[] = [];
    const signaler: QRtcSignalingTransport = {
        connect: async () => {},
        send: async (message) => {
            sentSignals.push(message);
        }
    };
    const dependencies = {
        nowEpochMs,
        timers: { ...createDefaultTimers(), nowMs: nowEpochMs },
        faultPort: createPassThroughTransportFaultPort(),
        createOfferId: new DeterministicRtcOfferIds().createOfferId,
        readServerExpiryEpochMs: () => Date.now(),
        firstConnectionGeneration: FIRST_CONNECTION_GENERATION,
        writeRetainedSignalsDueNow: async () => [],
        peerAdmission: UNGATED_TEST_PEER_ADMISSION
    };
    const service = new WebRtcConnectionService(signaler, input, dependencies);
    try {
        await exercise(service, sentSignals);
    }
    finally {
        for (const peerId of service.knownPeerIds()) {
            service.removePeerIfPresent(peerId);
        }
    }
}

describe('WebRtcConnectionService setup phases', () => {
    it('reports whether an ensure started a setup, found one in flight, or found the peer established', async () => {
        const fixture = createFixture();
        const started = fixture.service.ensurePeerConnectionStarted('z-peer', true);
        expect(started.right).toMatchObject({ outcome: 'setup-started', peer: { peerId: 'z-peer' } });
        expect(fixture.service.ensurePeerConnectionStarted('z-peer').right?.outcome).toBe('setup-in-flight');
        expect(fixture.service.inFlightPeerIds()).toEqual(['z-peer']);

        await fixture.nativePeer('z-peer').channels[0].open();

        expect(fixture.service.ensurePeerConnectionStarted('z-peer').right?.outcome).toBe('setup-established');
        expect(fixture.service.inFlightPeerIds()).toEqual([]);
    });

    it('stops reporting a setup in flight once its native connection has failed', () => {
        const fixture = createFixture();
        fixture.service.ensurePeerConnectionStarted('z-peer', true);

        makeNativePeerUnusable(fixture, 'failed');

        expect(fixture.service.knownPeerIds()).toEqual(['z-peer']);
        expect(fixture.service.inFlightPeerIds()).toEqual([]);
    });

    it('emits onEstablished once per setup when both the connection and its lane report open', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(1_000);
        const fixture = createFixture();
        const events: WebRtcConnectionService.PeerSetupEstablished[] = [];
        fixture.service.onRtcPeerLifecycleDo('test', {
            onCreated: () => {},
            onDeleted: () => {},
            onEstablished: (_peer, setup) => {
                events.push(setup);
            }
        });
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        vi.setSystemTime(1_250);
        const native = fixture.nativePeer('z-peer');

        native.setConnected();
        await native.channels[0].open();

        expect(events).toEqual([
            { phase: 'established', peerId: 'z-peer', startedAtEpochMs: 1_000, establishedAtEpochMs: 1_250 }
        ]);
    });

    it('ends the setup on removal and starts a fresh one for a replacement peer', () => {
        const fixture = createFixture();
        fixture.service.ensurePeerConnectionStarted('z-peer', true);
        fixture.service.removePeerIfPresent('z-peer');
        expect(fixture.service.inFlightPeerIds()).toEqual([]);

        expect(fixture.service.ensurePeerConnectionStarted('z-peer', true).right?.outcome).toBe('setup-started');
        expect(fixture.service.inFlightPeerIds()).toEqual(['z-peer']);
    });

    it('ends a setup whose lane start kills the connection and keeps its consumed attempt', () => {
        const fixture = createFixture(budgetInput());
        const lifecycle: string[] = [];
        fixture.service.onRtcPeerLifecycleDo('test', {
            onCreated: (peer) => {
                lifecycle.push(`created:${peer.peerId}`);
                const native = fixture.nativePeer(peer.peerId);
                vi.spyOn(native, 'createDataChannel').mockImplementation(() => {
                    native.close();
                    throw new Error('lane failed');
                });
            },
            onDeleted: (peer) => {
                lifecycle.push(`deleted:${peer.peerId}`);
            }
        });

        const failed = fixture.service.ensurePeerConnectionStarted('z-peer', true);

        expect(failed.left).toMatchObject({ kind: 'connect-failed', startedSetup: true });
        expect(isPeerSetupStarted(failed)).toBe(true);
        expect(lifecycle).toEqual(['created:z-peer', 'deleted:z-peer']);
        expect(fixture.service.knownPeerIds()).toEqual([]);
        expect(fixture.service.inFlightPeerIds()).toEqual([]);
        expect(fixture.service.peerConnectionAttemptDiagnostics('z-peer')?.attempts).toBe(1);
    });

    it('keeps a started setup dialing when a lane fails to start on a live connection', () => {
        const fixture = createFixture();
        fixture.service.onRtcPeerLifecycleDo('test', {
            onCreated: (peer) => {
                vi.spyOn(fixture.nativePeer(peer.peerId), 'createDataChannel').mockImplementation(() => {
                    throw new Error('lane failed');
                });
            },
            onDeleted: () => {}
        });

        const started = fixture.service.ensurePeerConnectionStarted('z-peer', true);

        expect(started.right).toMatchObject({ outcome: 'setup-started', peer: { peerId: 'z-peer' } });
        expect(isPeerSetupStarted(started)).toBe(true);
        expect(fixture.service.inFlightPeerIds()).toEqual(['z-peer']);
    });

    it('discards a peer whose native construction throws without any lifecycle notice', () => {
        const fixture = createFixture(budgetInput());
        const lifecycle: string[] = [];
        fixture.service.onRtcPeerLifecycleDo('test', {
            onCreated: (peer) => {
                lifecycle.push(`created:${peer.peerId}`);
            },
            onDeleted: (peer) => {
                lifecycle.push(`deleted:${peer.peerId}`);
            }
        });
        vi.stubGlobal(
            'RTCPeerConnection',
            class {
                constructor() {
                    throw new Error('ice configuration rejected');
                }
            }
        );

        const failed = fixture.service.ensurePeerConnectionStarted('z-peer', true);

        expect(failed.left).toMatchObject({ kind: 'connect-failed', startedSetup: false });
        expect(isPeerSetupStarted(failed)).toBe(false);
        expect(lifecycle).toEqual([]);
        expect(fixture.service.knownPeerIds()).toEqual([]);
        expect(fixture.service.inFlightPeerIds()).toEqual([]);
        expect(fixture.service.peerConnectionAttemptDiagnostics('z-peer')?.attempts).toBe(1);
    });
});

function makeNativePeerUnusable(fixture: NativeRtcConnectionFixture, state: 'failed' | 'reset'): void {
    if (state === 'reset') {
        const peer = fixture.service.readPeer('z-peer');
        if (!peer) {
            throw new Error('Expected the original peer');
        }
        peer.connection.reset();
        return;
    }
    const native = fixture.nativePeer('z-peer');
    native.connectionState = 'failed';
    native.onconnectionstatechange?.call(native, new Event('connectionstatechange'));
}
