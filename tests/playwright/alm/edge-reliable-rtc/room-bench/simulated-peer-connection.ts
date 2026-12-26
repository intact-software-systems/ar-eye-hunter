import { SimulatedEventTarget } from './simulated-event-target.ts';
import type { SimulatedNetwork } from './simulated-network.ts';
import { SimulatedOrderedChannel } from './simulated-ordered-channel.ts';
import type { SimulatedRealm } from './simulated-realm.ts';

/** What a browser takes for the parts of a connection that no packet delays: keys, certificates, its own threads. */
export interface SimulatedPeerTimes {
    /** Of each description a page makes or takes. */
    readonly descriptionMs: number;
    /** From both descriptions to an open channel, beside the packets it takes. */
    readonly handshakeMs: number;
    /** From the closing at one end to the other end's `close` event, beside the packet that tells it. */
    readonly remoteCloseMs: number;
}

/** One-way trips from the first connectivity check to an open channel: ICE, DTLS 1.2, SCTP. */
const HANDSHAKE_TRIPS = 10;
const HANDSHAKE_PACKET_BYTES = 400;
const HANDSHAKE_RESEND_MS = 500;
const LIVENESS_CHECK_MS = 1_000;
/** The closed-link check of the plan measured 6.0 to 7.6 s until a browser reports a silent link, and it fails 10 s later. */
const DISCONNECTED_AFTER_MS = 6_500;
const FAILED_AFTER_MS = 16_500;
/** About what Chromium writes for a connection with one data channel and no media. */
const DESCRIPTION_FILLER = 'a=simulated-attribute:0123456789abcdef\r\n'.repeat(10);
const CONNECTION_ID = /a=simulated-connection:(\S+)/;

/** Every peer connection of the room, by the id its description carries. */
export class SimulatedPeerNetwork {
    readonly network: SimulatedNetwork;
    readonly times: SimulatedPeerTimes;
    private readonly connections = new Map<string, SimulatedPeerConnection>();
    private opened = 0;

    constructor(network: SimulatedNetwork, times: SimulatedPeerTimes) {
        this.network = network;
        this.times = times;
    }

    register(connection: SimulatedPeerConnection, pageName: string): string {
        this.opened += 1;
        const id = `${pageName}/${this.opened}`;
        this.connections.set(id, connection);
        return id;
    }

    find(id: string): SimulatedPeerConnection | undefined {
        return this.connections.get(id);
    }

    forget(id: string): void {
        this.connections.delete(id);
    }
}

export class SimulatedDataChannel extends SimulatedEventTarget {
    readonly label: string;
    readonly ordered = true;
    readonly negotiated = false;
    readonly protocol = '';
    readonly id: number;
    binaryType = 'arraybuffer';
    bufferedAmountLowThreshold = 0;
    readyState: RTCDataChannelState = 'connecting';
    private readonly connection: SimulatedPeerConnection;
    private outgoing: SimulatedOrderedChannel | undefined;
    private bufferedBefore = 0;

    constructor(connection: SimulatedPeerConnection, label: string, id: number) {
        super();
        this.connection = connection;
        this.label = label;
        this.id = id;
    }

    get bufferedAmount(): number {
        return this.outgoing?.getQueuedBytes() ?? 0;
    }

    send(text: string): void {
        if (this.readyState !== 'open') {
            throw new DOMException(`RTCDataChannel.readyState is not 'open'`, 'InvalidStateError');
        }
        this.outgoing!.send(text);
        this.bufferedBefore = this.bufferedAmount;
    }

    close(): void {
        if (this.readyState === 'open' || this.readyState === 'connecting') {
            const other = this.readyState === 'open' ? this.connection.findRemoteChannel(this) : undefined;
            this.end();
            this.connection.tellPeer(() => other?.end());
        }
    }

    open(outgoing: SimulatedOrderedChannel): void {
        this.outgoing = outgoing;
        this.readyState = 'open';
        this.connection.tellInNextTask(this, new Event('open'));
    }

    accept(text: string): void {
        if (this.readyState === 'open') {
            this.connection.tellLocally(this, new MessageEvent('message', { data: text }));
        }
    }

    end(): void {
        if (this.readyState === 'closed') {
            return;
        }
        this.readyState = 'closed';
        this.outgoing?.close();
        this.connection.tellLocally(this, new Event('close'));
    }

    /** Its tab is gone: nothing it was sent arrives, and nothing answers. */
    abandon(): void {
        this.readyState = 'closed';
        this.outgoing?.close();
        this.connection.findIncoming(this)?.stopReceiving();
    }

    getOutgoing(): SimulatedOrderedChannel | undefined {
        return this.outgoing;
    }

    tellWhenDrained(): void {
        const buffered = this.bufferedAmount;
        if (this.bufferedBefore > this.bufferedAmountLowThreshold && buffered <= this.bufferedAmountLowThreshold) {
            this.connection.tellLocally(this, new Event('bufferedamountlow'));
        }
        this.bufferedBefore = buffered;
    }
}

/** A peer connection for data channels alone. Descriptions, glare and states follow the W3C text; the packets are simulated. */
export class SimulatedPeerConnection extends SimulatedEventTarget {
    connectionState: RTCPeerConnectionState = 'new';
    signalingState: RTCSignalingState = 'stable';
    localDescription: RTCSessionDescriptionInit | null = null;
    remoteDescription: RTCSessionDescriptionInit | null = null;
    currentLocalDescription: RTCSessionDescriptionInit | null = null;
    currentRemoteDescription: RTCSessionDescriptionInit | null = null;
    /** The platform reads here that the other end closed, since the connection itself goes on to say `connected`. */
    sctp: { readonly state: 'connected' | 'closed'; } | null = null;
    readonly channels = new Map<number, SimulatedDataChannel>();
    readonly id: string;
    /** The other end's channel of each open channel of this end. */
    private readonly remoteChannels = new Map<SimulatedDataChannel, SimulatedDataChannel>();
    private readonly realm: SimulatedRealm;
    private readonly peers: SimulatedPeerNetwork;
    private readonly DataChannel: typeof SimulatedDataChannel;
    private peer: SimulatedPeerConnection | undefined;
    private hasRemoteCandidate = false;
    private hasGathered = false;
    private isStarting = false;
    private isAbandoned = false;
    /** Its peer closed the connection or its tab, so no packet comes back. */
    private hasPeerLeft = false;
    private lastArrivalAtMs = 0;
    private roundTripMs = 0;

    constructor(realm: SimulatedRealm, peers: SimulatedPeerNetwork, DataChannel: typeof SimulatedDataChannel) {
        super();
        this.DataChannel = DataChannel;
        this.realm = realm;
        this.peers = peers;
        this.id = peers.register(this, realm.name);
    }

    get iceConnectionState(): string {
        return this.connectionState === 'connecting' ? 'checking' : this.connectionState;
    }

    get iceGatheringState(): string {
        return this.hasGathered ? 'complete' : 'new';
    }

    createDataChannel(label: string): SimulatedDataChannel {
        const channel = new this.DataChannel(this, label, this.channels.size);
        this.channels.set(channel.id, channel);
        this.realm.schedule(0, () => {
            if (this.signalingState === 'stable' && this.connectionState !== 'closed') {
                this.tell(new Event('negotiationneeded'));
            }
        });
        return channel;
    }

    async setLocalDescription(given?: RTCSessionDescriptionInit): Promise<void> {
        await this.takeTime(this.peers.times.descriptionMs);
        const type = given?.type ?? (this.signalingState === 'have-remote-offer' ? 'answer' : 'offer');
        if (type === 'rollback') {
            this.signalingState = 'stable';
            this.localDescription = this.currentLocalDescription;
            return;
        }
        const description = { type, sdp: this.toSdp() };
        this.localDescription = description;
        if (type === 'answer') {
            this.currentLocalDescription = description;
            this.settleSignaling();
        }
        else {
            this.changeSignaling('have-local-offer');
        }
        this.gatherCandidates();
    }

    async setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
        await this.takeTime(this.peers.times.descriptionMs);
        if (description.type === 'rollback') {
            this.signalingState = 'stable';
            return;
        }
        if (description.type === 'answer' && this.signalingState !== 'have-local-offer') {
            throw new DOMException(`Called in wrong state: ${this.signalingState}`, 'InvalidStateError');
        }
        this.remoteDescription = description;
        this.peer = this.peers.find(CONNECTION_ID.exec(description.sdp ?? '')?.[1] ?? '');
        this.hasRemoteCandidate ||= description.sdp?.includes('a=candidate:') === true;
        if (description.type === 'answer') {
            this.currentLocalDescription = this.localDescription;
            this.settleSignaling();
        }
        else {
            this.changeSignaling('have-remote-offer');
        }
    }

    async addIceCandidate(candidate?: RTCIceCandidateInit | null): Promise<void> {
        if (this.remoteDescription === null) {
            throw new DOMException('The remote description was null', 'InvalidStateError');
        }
        if (candidate?.candidate) {
            this.hasRemoteCandidate = true;
            this.startWhenBothAgree();
        }
    }

    restartIce(): void {
        this.realm.schedule(0, () => this.tell(new Event('negotiationneeded')));
    }

    getTransceivers(): readonly never[] {
        return [];
    }

    getSenders(): readonly never[] {
        return [];
    }

    getConfiguration(): object {
        return {};
    }

    async getStats(): Promise<ReadonlyMap<string, object>> {
        return new Map<string, object>([
            ['transport', { id: 'transport', type: 'transport', selectedCandidatePairId: 'pair' }],
            ['pair', { id: 'pair', type: 'candidate-pair', currentRoundTripTime: this.roundTripMs / 1_000 }]
        ]);
    }

    close(): void {
        if (this.connectionState === 'closed') {
            return;
        }
        const { peer } = this;
        this.connectionState = 'closed';
        this.sctp = this.sctp && { state: 'closed' };
        this.signalingState = 'closed';
        this.channels.forEach((channel) => channel.end());
        this.peers.forget(this.id);
        if (peer?.peer === this) {
            this.tellPeer(() => peer.endByPeer());
        }
    }

    findRemoteChannel(channel: SimulatedDataChannel): SimulatedDataChannel | undefined {
        return this.remoteChannels.get(channel);
    }

    findIncoming(channel: SimulatedDataChannel): SimulatedOrderedChannel | undefined {
        return this.remoteChannels.get(channel)?.getOutgoing();
    }

    /** In a task of its own: a browser hands a page its new channel before it tells that the channel is open. */
    tellInNextTask(target: SimulatedEventTarget, event: Event): void {
        this.realm.schedule(0, () => target.tell(event));
    }

    /** Runs `run` at the other end once a packet has told it, the packet repeated until it arrives. */
    tellPeer(run: () => void): void {
        this.sendUntilArrived(this.peer?.id ?? 'nobody', () => {
            this.realm.clock.schedule(this.peers.times.remoteCloseMs, run);
        });
    }

    tellLocally(target: SimulatedEventTarget, event: Event): void {
        if (!this.realm.getIsClosed()) {
            target.tell(event);
        }
    }

    /** The tab of this end is gone. It tells nobody; what the other end sends to it is lost. */
    abandon(): void {
        this.isAbandoned = true;
        this.channels.forEach((channel) => channel.abandon());
        this.peers.forget(this.id);
    }

    /** Measured in Chromium: the channel ends with an error, and the connection's own state does not change. */
    private endByPeer(): void {
        if (this.connectionState === 'closed') {
            return;
        }
        this.hasPeerLeft = true;
        this.sctp = { state: 'closed' };
        this.channels.forEach((channel) => {
            this.tellLocally(channel, new Event('error'));
            channel.end();
        });
    }

    private async takeTime(durationMs: number): Promise<void> {
        await new Promise<void>((resolve) => this.realm.schedule(durationMs, resolve));
        if (this.connectionState === 'closed') {
            throw new DOMException('The RTCPeerConnection\'s signalingState is \'closed\'.', 'InvalidStateError');
        }
    }

    private toSdp(): string {
        const candidate = this.hasGathered ? `a=${this.toCandidate()}\r\n` : '';
        return `v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=simulated-connection:${this.id}\r\n` +
            `${DESCRIPTION_FILLER}${candidate}`;
    }

    private toCandidate(): string {
        return 'candidate:1 1 udp 2113937151 127.0.0.1 50000 typ host generation 0';
    }

    private gatherCandidates(): void {
        if (this.hasGathered) {
            return;
        }
        this.realm.schedule(this.peers.times.descriptionMs, () => {
            this.hasGathered = true;
            const init = { candidate: this.toCandidate(), sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'sim' };
            this.tellCandidate({ ...init, toJSON: () => init });
            this.tellCandidate(null);
        });
    }

    private tellCandidate(candidate: object | null): void {
        this.tell(Object.assign(new Event('icecandidate'), { candidate }));
    }

    private changeSignaling(state: RTCSignalingState): void {
        this.signalingState = state;
        this.tell(new Event('signalingstatechange'));
    }

    private changeConnection(state: RTCPeerConnectionState): void {
        if (this.connectionState !== state && this.connectionState !== 'closed') {
            this.connectionState = state;
            this.tellLocally(this, new Event('connectionstatechange'));
        }
    }

    private settleSignaling(): void {
        this.changeSignaling('stable');
        this.startWhenBothAgree();
    }

    private startWhenBothAgree(): void {
        const { peer } = this;
        if (peer === undefined || peer.peer !== this || this.isStarting) {
            return;
        }
        const agree = [this, peer].every((end) => end.hasRemoteCandidate && end.signalingState === 'stable');
        if (!agree) {
            return;
        }
        this.isStarting = true;
        peer.isStarting = true;
        this.changeConnection('connecting');
        peer.changeConnection('connecting');
        this.shakeHands(peer, HANDSHAKE_TRIPS);
    }

    private shakeHands(peer: SimulatedPeerConnection, tripsLeft: number): void {
        if ([this, peer].some((end) => end.connectionState === 'closed' || end.isAbandoned)) {
            return;
        }
        if (tripsLeft > 0) {
            const [from, to]: readonly SimulatedPeerConnection[] = tripsLeft % 2 === 0 ? [this, peer] : [peer, this];
            from!.sendUntilArrived(to!.id, () => this.shakeHands(peer, tripsLeft - 1));
            return;
        }
        this.realm.clock.schedule(this.peers.times.handshakeMs, () => this.openChannels(peer));
    }

    private openChannels(peer: SimulatedPeerConnection): void {
        if ([this, peer].some((end) => end.connectionState === 'closed' || end.isAbandoned)) {
            return;
        }
        this.sctp = { state: 'connected' };
        peer.sctp = { state: 'connected' };
        this.changeConnection('connected');
        peer.changeConnection('connected');
        for (const [offerer, answerer] of [[this, peer], [peer, this]] as const) {
            for (
                const channel of [...offerer.channels.values()].filter(({ readyState }) => readyState === 'connecting')
            ) {
                const accepted = new answerer.DataChannel(answerer, channel.label, answerer.channels.size);
                offerer.join(channel, answerer, accepted);
            }
        }
        this.watchLiveness();
        peer.watchLiveness();
    }

    private join(
        channel: SimulatedDataChannel,
        answerer: SimulatedPeerConnection,
        accepted: SimulatedDataChannel
    ): void {
        answerer.channels.set(accepted.id, accepted);
        this.remoteChannels.set(channel, accepted);
        answerer.remoteChannels.set(accepted, channel);
        accepted.open(answerer.createOutgoing(accepted, channel, this));
        answerer.tellLocally(answerer, Object.assign(new Event('datachannel'), { channel: accepted }));
        channel.open(this.createOutgoing(channel, accepted, answerer));
    }

    private createOutgoing(
        from: SimulatedDataChannel,
        to: SimulatedDataChannel,
        receiver: SimulatedPeerConnection
    ): SimulatedOrderedChannel {
        const { clock } = this.realm;
        return new SimulatedOrderedChannel({
            clock,
            network: this.peers.network,
            linkName: `${this.id}>${receiver.id}`,
            answerLinkName: `${receiver.id}>${this.id}`,
            deliver: (text) => to.accept(text),
            onQueueDrained: () => from.tellWhenDrained(),
            onPacketArrived: (side) => {
                (side === 'sender' ? this : receiver).lastArrivalAtMs = clock.nowMs();
            }
        });
    }

    private sendUntilArrived(toId: string, arrive: () => void): void {
        const { clock } = this.realm;
        let hasArrived = false;
        const send = (): void => {
            if (hasArrived) {
                return;
            }
            this.peers.network.sendDatagram({
                linkName: `${this.id}>${toId}`,
                sizeBytes: HANDSHAKE_PACKET_BYTES,
                arrive: () => {
                    if (!hasArrived) {
                        hasArrived = true;
                        arrive();
                    }
                }
            });
            clock.schedule(HANDSHAKE_RESEND_MS, send);
        };
        send();
    }

    /** Checks the link as a browser does, with a packet and its answer; needless while no packet can be lost. */
    private watchLiveness(): void {
        this.lastArrivalAtMs = this.realm.clock.nowMs();
        const check = (): void => {
            const { peer } = this;
            if (this.connectionState === 'closed' || this.connectionState === 'failed' || peer === undefined) {
                return;
            }
            this.realm.schedule(LIVENESS_CHECK_MS, check);
            const nowMs = this.realm.clock.nowMs();
            const canPeerAnswer = !peer.isAbandoned && !this.hasPeerLeft;
            if (canPeerAnswer && !this.peers.network.getIsImpaired()) {
                this.lastArrivalAtMs = nowMs;
                this.changeConnection('connected');
                return;
            }
            if (canPeerAnswer) {
                this.checkLink(peer, nowMs);
            }
            const silentMs = nowMs - this.lastArrivalAtMs;
            this.changeConnection(
                silentMs > FAILED_AFTER_MS ? 'failed' : silentMs > DISCONNECTED_AFTER_MS ? 'disconnected' : 'connected'
            );
        };
        this.realm.schedule(LIVENESS_CHECK_MS, check);
    }

    private checkLink(peer: SimulatedPeerConnection, sentAtMs: number): void {
        const { network } = this.peers;
        network.sendDatagram({
            linkName: `${this.id}>${peer.id}`,
            sizeBytes: 100,
            arrive: () =>
                peer.connectionState === 'closed' || peer.isAbandoned || network.sendDatagram({
                    linkName: `${peer.id}>${this.id}`,
                    sizeBytes: 100,
                    arrive: () => {
                        this.lastArrivalAtMs = this.realm.clock.nowMs();
                        this.roundTripMs = this.lastArrivalAtMs - sentAtMs;
                    }
                })
        });
    }
}
