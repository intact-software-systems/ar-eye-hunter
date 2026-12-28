import { vi } from 'vitest';

import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import type { TransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type {
    QRtcSignalingMessage,
    QRtcSignalingTransport,
    QRtcSignalingTransportInput
} from '@shared/webrtc/qrtc-signaling-contracts.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';

import { DeterministicRtcOfferIds } from './webrtc/deterministic-rtc-offer-ids.ts';

export interface NativeRtcRuntime {
    readonly createdConnections: readonly SimulatedNativeRtcPeerConnection[];
    dispose(): void;
}

export function installNativeRtcRuntime(): NativeRtcRuntime {
    const createdConnections: SimulatedNativeRtcPeerConnection[] = [];
    class NativePeer extends SimulatedNativeRtcPeerConnection {
        constructor(configuration?: RTCConfiguration) {
            super(configuration);
            createdConnections.push(this);
        }
    }
    vi.stubGlobal('RTCPeerConnection', NativePeer);
    return {
        createdConnections,
        dispose: () => {
            for (const connection of createdConnections) {
                connection.close();
            }
            vi.unstubAllGlobals();
        }
    };
}

export interface NativeRtcConnectionFixture {
    readonly service: WebRtcConnectionService;
    readonly signaler: QRtcSignalingTransport;
    readonly sentSignals: readonly QRtcSignalingMessage[];
    /** Senders of the signals a hold release asked the transport to bring due; none is redelivered, so each stays held. */
    readonly broughtDueSenderIds: readonly string[];
    receive(message: QRtcSignalingMessage): Promise<void | 'retry'>;
    receiveResource(resource: string, senderId?: string): Promise<void | 'retry'>;
    nativePeer(peerId: string): SimulatedNativeRtcPeerConnection;
    createdPeerIds(): readonly string[];
    dispose(): void;
}

namespace NativeRtcSignalingTransport {
    export interface Input {
        readonly sessionId: string;
        readonly token: string;
        readonly rtcSignalingTopicId: string;
    }
}

class NativeRtcSignalingTransport implements QRtcSignalingTransport {
    private readonly input: NativeRtcSignalingTransport.Input;
    private connected: QRtcSignalingTransportInput | undefined;
    readonly sentSignals: QRtcSignalingMessage[] = [];

    constructor(input: NativeRtcSignalingTransport.Input) {
        this.input = input;
    }

    async connect(input: QRtcSignalingTransportInput): Promise<void> {
        this.connected = input;
    }

    async send(message: QRtcSignalingMessage): Promise<void> {
        this.sentSignals.push(message);
    }

    readonly receiveResource = async (resource: string, senderId = 'z-peer'): Promise<void | 'retry'> => {
        const connected = this.connected;
        if (!connected) {
            throw new Error('Connect the signaling transport before receiving');
        }
        const envelope = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId,
                route: newALEventRoute(this.input.rtcSignalingTopicId, this.input.sessionId),
                toPeerId: this.input.sessionId,
                typeId: 'rtc',
                resource: null
            }
        );
        return await connected.callbacks.onMessage(this.input.sessionId, this.input.token, { ...envelope, payload: { ...envelope.payload, resource } });
    };

    readonly receive = (message: QRtcSignalingMessage): Promise<void | 'retry'> => this.receiveResource(JSON.stringify(message), message.fromId);
}

/** What the fixture's service is built with besides its input. */
export interface NativeRtcConnectionPorts {
    readonly signalingDiagnostics?: RtcSignalingDiagnostics;
    readonly faultPort: TransportFaultPort;
    readonly peerAdmission: WebRtcConnectionService.PeerAdmission;
    /** Absent, the device's clock agrees with the server's. */
    readonly readServerExpiryEpochMs?: WebRtcConnectionService.Dependencies['readServerExpiryEpochMs'];
}

export function createNativeRtcConnectionFixture(
    input: WebRtcConnectionService.InputDto,
    runtime: NativeRtcRuntime,
    ports: NativeRtcConnectionPorts
): NativeRtcConnectionFixture {
    const signaler = new NativeRtcSignalingTransport(input);
    const broughtDueSenderIds: string[] = [];
    const dependencies = {
        signalingDiagnostics: ports.signalingDiagnostics,
        faultPort: ports.faultPort,
        createOfferId: new DeterministicRtcOfferIds().createOfferId,
        nowEpochMs: () => Date.now(),
        timers: createDefaultTimers(),
        readServerExpiryEpochMs: ports.readServerExpiryEpochMs ?? (() => Date.now()),
        firstConnectionGeneration: Date.now(),
        writeRetainedSignalsDueNow: async (envelopes: readonly ALMessage[]) => {
            broughtDueSenderIds.push(...envelopes.map((envelope) => envelope.id.senderId));
            return [];
        },
        peerAdmission: ports.peerAdmission
    };
    const allocatedPeers: WebRtcConnectionService.Peer[] = [];
    const service = new WebRtcConnectionService(signaler, input, dependencies);
    service.onRtcPeerLifecycleDo('native-fixture', {
        onCreated: (peer) => {
            allocatedPeers.push(peer);
        },
        onDeleted: () => {}
    });
    return {
        service,
        signaler,
        sentSignals: signaler.sentSignals,
        broughtDueSenderIds,
        receiveResource: signaler.receiveResource,
        receive: signaler.receive,
        createdPeerIds: () =>
            allocatedPeers.filter((peer) => runtime.createdConnections.some((nativeConnection) => nativeConnection === peer.connection.status.pc)).map((peer) =>
                peer.peerId
            ),
        nativePeer: (peerId) => {
            const nativePeerConnection = service.readPeer(peerId)?.connection.status.pc;
            const nativeConnection = runtime.createdConnections.find((candidate) => candidate === nativePeerConnection);
            if (!nativeConnection) {
                throw new Error(`No native peer for ${peerId}`);
            }
            return nativeConnection;
        },
        dispose: () => {
            for (const peerId of service.knownPeerIds()) {
                service.removePeerIfPresent(peerId);
            }
        }
    };
}

export class SimulatedNativeRtcDataChannel extends EventTarget implements RTCDataChannel {
    readonly label: string;
    readonly id = 1;
    readonly protocol: string;
    readonly negotiated: boolean;
    readonly ordered: boolean;
    readonly maxPacketLifeTime: number | null;
    readonly maxRetransmits: number | null;
    bufferedAmount = 0;
    bufferedAmountLowThreshold = 0;
    binaryType: BinaryType = 'arraybuffer';
    readyState: RTCDataChannelState = 'connecting';
    onopen: RTCDataChannel['onopen'] = null;
    onclose: RTCDataChannel['onclose'] = null;
    onclosing: RTCDataChannel['onclosing'] = null;
    onerror: RTCDataChannel['onerror'] = null;
    onmessage: RTCDataChannel['onmessage'] = null;
    onbufferedamountlow: RTCDataChannel['onbufferedamountlow'] = null;
    readonly sent: (string | Blob | ArrayBuffer | ArrayBufferView<ArrayBuffer>)[] = [];

    constructor(label: string, init: RTCDataChannelInit = {}) {
        super();
        this.label = label;
        this.protocol = init.protocol ?? '';
        this.negotiated = init.negotiated ?? false;
        this.ordered = init.ordered ?? true;
        this.maxPacketLifeTime = init.maxPacketLifeTime ?? null;
        this.maxRetransmits = init.maxRetransmits ?? null;
    }

    async open(): Promise<void> {
        this.readyState = 'open';
        await this.onopen?.call(this, new Event('open'));
    }

    /** As in a browser, the close event comes after `close()` has returned. */
    async close(): Promise<void> {
        if (this.readyState === 'closed') {
            return;
        }
        this.readyState = 'closed';
        await Promise.resolve();
        await this.onclose?.call(this, new Event('close'));
    }

    async fail(): Promise<void> {
        this.readyState = 'closed';
        await this.onerror?.call(this, new NativeRtcErrorEvent());
    }

    async receive(data: string | Blob | ArrayBuffer | ArrayBufferView<ArrayBuffer>): Promise<void> {
        await this.onmessage?.call(this, new MessageEvent('message', { data }));
    }

    async drain(): Promise<void> {
        await this.onbufferedamountlow?.call(this, new Event('bufferedamountlow'));
    }

    send(data: string | Blob | ArrayBuffer | ArrayBufferView<ArrayBuffer>): void {
        if (this.readyState !== 'open') {
            throw new Error('Native channel is not open');
        }
        this.sent.push(data);
    }
}

class NativeRtcErrorEvent extends Event implements RTCErrorEvent {
    readonly error: RTCError = Object.assign(new DOMException('Native data channel failed', 'OperationError'), {
        errorDetail: 'data-channel-failure' as const,
        receivedAlert: null,
        sctpCauseCode: null,
        sdpLineNumber: null,
        sentAlert: null
    });

    constructor() {
        super('error');
    }
}

class NativeDataChannelEvent extends Event implements RTCDataChannelEvent {
    readonly channel: RTCDataChannel;
    constructor(channel: RTCDataChannel) {
        super('datachannel');
        this.channel = channel;
    }
}

class NativeSessionDescription implements RTCSessionDescription {
    readonly type: RTCSdpType;
    readonly sdp: string;
    constructor(input: RTCSessionDescriptionInit) {
        this.type = input.type;
        this.sdp = input.sdp ?? '';
    }
    toJSON(): RTCSessionDescriptionInit {
        return { type: this.type, sdp: this.sdp };
    }
}

class NativeIceTransport extends EventTarget implements RTCIceTransport {
    readonly gatheringState: RTCIceGathererState = 'complete';
    ongatheringstatechange: RTCIceTransport['ongatheringstatechange'] = null;
    onselectedcandidatepairchange: RTCIceTransport['onselectedcandidatepairchange'] = null;
    onstatechange: RTCIceTransport['onstatechange'] = null;
    readonly state: RTCIceTransportState = 'connected';
    getSelectedCandidatePair(): RTCIceCandidatePair | null {
        return null;
    }
}

class NativeDtlsTransport extends EventTarget implements RTCDtlsTransport {
    readonly iceTransport = new NativeIceTransport();
    onerror: RTCDtlsTransport['onerror'] = null;
    onstatechange: RTCDtlsTransport['onstatechange'] = null;
    state: RTCDtlsTransportState = 'connected';
    getRemoteCertificates(): ArrayBuffer[] {
        return [];
    }
}

class NativeSctpTransport extends EventTarget implements RTCSctpTransport {
    readonly maxChannels = null;
    readonly maxMessageSize = 262_144;
    onstatechange: RTCSctpTransport['onstatechange'] = null;
    state: RTCSctpTransportState = 'connected';
    readonly transport = new NativeDtlsTransport();
}

export class SimulatedNativeRtcPeerConnection extends EventTarget implements RTCPeerConnection {
    sctp: NativeSctpTransport | null = null;
    readonly pendingRemoteDescription = null;
    connectionState: RTCPeerConnectionState = 'new';
    iceConnectionState: RTCIceConnectionState = 'new';
    iceGatheringState: RTCIceGatheringState = 'new';
    signalingState: RTCSignalingState = 'stable';
    pendingLocalDescription: RTCSessionDescription | null = null;
    currentLocalDescription: RTCSessionDescription | null = null;
    remoteDescription: RTCSessionDescription | null = null;
    onconnectionstatechange: RTCPeerConnection['onconnectionstatechange'] = null;
    ondatachannel: RTCPeerConnection['ondatachannel'] = null;
    onicecandidate: RTCPeerConnection['onicecandidate'] = null;
    onicecandidateerror: RTCPeerConnection['onicecandidateerror'] = null;
    oniceconnectionstatechange: RTCPeerConnection['oniceconnectionstatechange'] = null;
    onicegatheringstatechange: RTCPeerConnection['onicegatheringstatechange'] = null;
    onnegotiationneeded: RTCPeerConnection['onnegotiationneeded'] = null;
    onsignalingstatechange: RTCPeerConnection['onsignalingstatechange'] = null;
    ontrack: RTCPeerConnection['ontrack'] = null;
    readonly channels: SimulatedNativeRtcDataChannel[] = [];
    readonly receivedDescriptions: RTCSessionDescriptionInit[] = [];
    readonly receivedCandidates: (RTCIceCandidateInit | null)[] = [];
    private configuration: RTCConfiguration;

    constructor(configuration: RTCConfiguration = {}) {
        super();
        this.configuration = configuration;
    }

    get localDescription(): RTCSessionDescription | null {
        return this.pendingLocalDescription ?? this.currentLocalDescription;
    }
    /** Unknown until the remote end has described itself, as in a browser. */
    get canTrickleIceCandidates(): boolean | null {
        return this.remoteDescription ? true : null;
    }
    get currentRemoteDescription(): RTCSessionDescription | null {
        return this.remoteDescription;
    }

    setConnected(): void {
        this.connectionState = 'connected';
        this.sctp = new NativeSctpTransport();
        this.onconnectionstatechange?.call(this, new Event('connectionstatechange'));
    }

    /** The native connection ends on its own, as when the other end goes away. */
    async closeRemotely(): Promise<void> {
        this.connectionState = 'closed';
        await this.onconnectionstatechange?.call(this, new Event('connectionstatechange'));
    }

    /** What the remote side closing its peer leaves behind: a connection that still reports connected. */
    endSctpAssociation(): void {
        if (!this.sctp) {
            throw new Error('The SCTP association starts when the connection connects');
        }
        this.sctp.transport.state = 'closed';
        this.sctp.state = 'closed';
    }

    createDataChannel(label: string, init?: RTCDataChannelInit): SimulatedNativeRtcDataChannel {
        const channel = new SimulatedNativeRtcDataChannel(label, init);
        this.channels.push(channel);
        return channel;
    }

    async receiveDataChannel(label: string): Promise<SimulatedNativeRtcDataChannel> {
        const channel = this.createDataChannel(label);
        await this.ondatachannel?.call(this, new NativeDataChannelEvent(channel));
        return channel;
    }

    async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
        this.receivedDescriptions.push(description);
        this.remoteDescription = new NativeSessionDescription(description);
        if (description.type === 'answer') {
            this.currentLocalDescription = this.pendingLocalDescription;
            this.pendingLocalDescription = null;
        }
        this.signalingState = description.type === 'offer' ? 'have-remote-offer' : 'stable';
    }

    async setLocalDescription(description?: RTCLocalSessionDescriptionInit): Promise<void> {
        const type = description?.type ?? (this.signalingState === 'have-remote-offer' ? 'answer' : 'offer');
        const applied = new NativeSessionDescription({ type, sdp: description?.sdp ?? `${type}-sdp` });
        this.pendingLocalDescription = type === 'offer' ? applied : null;
        if (type === 'answer') {
            this.currentLocalDescription = applied;
        }
        this.signalingState = type === 'offer' ? 'have-local-offer' : 'stable';
    }

    async addIceCandidate(candidate: RTCIceCandidateInit | null = null): Promise<void> {
        this.receivedCandidates.push(candidate);
    }

    close(): void {
        if (this.connectionState === 'closed') {
            return;
        }
        this.connectionState = 'closed';
        this.signalingState = 'closed';
        for (const channel of this.channels) {
            channel.close();
        }
        this.onconnectionstatechange?.call(this, new Event('connectionstatechange'));
    }

    getConfiguration(): RTCConfiguration {
        return this.configuration;
    }
    setConfiguration(configuration: RTCConfiguration = {}): void {
        this.configuration = configuration;
    }
    getTransceivers(): RTCRtpTransceiver[] {
        return [];
    }
    getSenders(): RTCRtpSender[] {
        return [];
    }
    getReceivers(): RTCRtpReceiver[] {
        return [];
    }
    async getStats(): Promise<RTCStatsReport> {
        return new Map();
    }
    restartIce(): void {}
    removeTrack(_sender: RTCRtpSender): void {
        throw new Error('Media tracks are outside this native fixture');
    }
    addTrack(_track: MediaStreamTrack, ..._streams: MediaStream[]): RTCRtpSender {
        throw new Error('Media tracks are outside this native fixture');
    }
    addTransceiver(): RTCRtpTransceiver {
        throw new Error('Media tracks are outside this native fixture');
    }
    createOffer(): Promise<RTCSessionDescriptionInit>;
    createOffer(success: RTCSessionDescriptionCallback, failure: RTCPeerConnectionErrorCallback): Promise<void>;
    async createOffer(success?: RTCOfferOptions | RTCSessionDescriptionCallback): Promise<RTCSessionDescriptionInit | void> {
        const description: RTCSessionDescriptionInit = { type: 'offer', sdp: 'offer-sdp' };
        if (typeof success === 'function') {
            success(description);
        }
        else {
            return description;
        }
    }
    createAnswer(): Promise<RTCSessionDescriptionInit>;
    createAnswer(success: RTCSessionDescriptionCallback, failure: RTCPeerConnectionErrorCallback): Promise<void>;
    async createAnswer(success?: RTCAnswerOptions | RTCSessionDescriptionCallback): Promise<RTCSessionDescriptionInit | void> {
        const description: RTCSessionDescriptionInit = { type: 'answer', sdp: 'answer-sdp' };
        if (typeof success === 'function') {
            success(description);
        }
        else {
            return description;
        }
    }
}

export class NativeIceCandidateEvent extends Event implements RTCPeerConnectionIceEvent {
    readonly candidate: RTCIceCandidate;

    constructor(candidate: string) {
        super('icecandidate');
        this.candidate = {
            candidate,
            address: null,
            component: null,
            foundation: null,
            port: null,
            priority: null,
            protocol: null,
            relatedAddress: null,
            relatedPort: null,
            sdpMLineIndex: null,
            sdpMid: null,
            tcpType: null,
            type: null,
            usernameFragment: null,
            toJSON: () => ({ candidate })
        };
    }
}
