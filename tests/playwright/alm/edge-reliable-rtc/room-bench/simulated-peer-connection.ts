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
const LIVENESS_PACKET_BYTES = 100;
/** Measured in Chromium: an end whose checks were never answered fails this long after its first one. */
const FAILED_UNANSWERED_AFTER_MS = 15_000;
/** The closed-link check of the plan measured 6.0 to 7.6 s until a browser reports a silent link, and it fails 10 s later. */
const DISCONNECTED_AFTER_MS = 6_500;
const FAILED_AFTER_MS = 16_500;
/** About what Chromium writes for a connection with one data channel and no media. */
const DESCRIPTION_FILLER = 'a=simulated-attribute:0123456789abcdef\r\n'.repeat(10);
const CONNECTION_ID = /a=simulated-connection:(\S+)/;

/** About what tells the other end that a channel opened or closed. */
const CONTROL_MESSAGE_BYTES = 20;

/** What travels on a data channel in the order it was sent: its opening, its texts and its closing. */
type ChannelMessage = { readonly kind: 'open' | 'close'; } | { readonly kind: 'text'; readonly text: string; };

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
    private outgoing: SimulatedOrderedChannel<ChannelMessage> | undefined;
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
        this.outgoing!.send({ kind: 'text', text }, Buffer.byteLength(text));
        this.bufferedBefore = this.bufferedAmount;
    }

    close(): void {
        if (this.readyState === 'connecting') {
            this.end();
        }
        else if (this.readyState === 'open') {
            this.sendClosing();
        }
    }

    open(outgoing: SimulatedOrderedChannel<ChannelMessage>): void {
        this.outgoing = outgoing;
        this.readyState = 'open';
        this.connection.tellInNextTask(this, new Event('open'));
    }

    accept(text: string): void {
        if (this.readyState === 'open') {
            this.connection.tellLocally(this, new MessageEvent('message', { data: text }));
        }
    }

    /** The other end closes this channel, or answers that it heard this end close it. */
    acceptClosing(): void {
        if (this.readyState === 'open') {
            this.sendClosing();
        }
        this.connection.endAfterRemoteClose(this);
    }

    end(): void {
        if (this.readyState !== 'closed') {
            this.readyState = 'closed';
            this.connection.tellLocally(this, new Event('close'));
        }
    }

    /** Its whole connection ended, so nothing of it is sent again. */
    endWithConnection(): void {
        this.outgoing?.endSending();
        this.end();
    }

    tellWhenDrained(): void {
        const buffered = this.bufferedAmount;
        if (this.bufferedBefore > this.bufferedAmountLowThreshold && buffered <= this.bufferedAmountLowThreshold) {
            this.connection.tellLocally(this, new Event('bufferedamountlow'));
        }
        this.bufferedBefore = buffered;
    }

    private sendClosing(): void {
        this.readyState = 'closing';
        this.outgoing!.send({ kind: 'close' }, CONTROL_MESSAGE_BYTES);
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
    /** This end's channel for each channel that the other end sends on. */
    private readonly channelByRemote = new Map<SimulatedDataChannel, SimulatedDataChannel>();
    private readonly realm: SimulatedRealm;
    private readonly peers: SimulatedPeerNetwork;
    private readonly DataChannel: typeof SimulatedDataChannel;
    private peer: SimulatedPeerConnection | undefined;
    private hasRemoteCandidate = false;
    private hasGathered = false;
    /** It has checked the way to its peer since both descriptions and a candidate were there. */
    private isChecking = false;
    private wasAnswered = false;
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
            if (this.sctp?.state === 'connected') {
                this.openLateChannel(channel);
            }
            else if (this.signalingState === 'stable') {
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
            this.startChecking();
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
        this.abandon();
        // Once, as Chromium does: when it is lost, the other end finds only silence.
        if (peer?.peer === this) {
            this.sendPacketTo(peer, () => {
                this.realm.clock.schedule(this.peers.times.remoteCloseMs, () => peer.endByPeer());
            });
        }
    }

    /** In a task of its own: a browser hands a page its new channel before it tells that the channel is open. */
    tellInNextTask(target: SimulatedEventTarget, event: Event): void {
        this.realm.schedule(0, () => target.tell(event));
    }

    endAfterRemoteClose(channel: SimulatedDataChannel): void {
        this.realm.clock.schedule(this.peers.times.remoteCloseMs, () => channel.end());
    }

    tellLocally(target: SimulatedEventTarget, event: Event): void {
        if (!this.realm.getIsClosed()) {
            target.tell(event);
        }
    }

    /** Ends this end alone, as a tab that is gone does: nobody is told, and what is sent to it is lost. */
    abandon(): void {
        this.connectionState = 'closed';
        this.sctp = this.sctp && { state: 'closed' };
        this.signalingState = 'closed';
        this.channels.forEach((channel) => channel.endWithConnection());
        this.peers.forget(this.id);
    }

    /** Measured in Chromium: the channel ends with an error, and the connection's own state does not change. */
    private endByPeer(): void {
        if (this.sctp?.state !== 'connected') {
            return;
        }
        this.sctp = { state: 'closed' };
        for (const channel of [...this.channels.values()].filter(({ readyState }) => readyState !== 'closed')) {
            this.tellLocally(channel, new Event('error'));
            channel.endWithConnection();
        }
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
        this.startChecking();
    }

    /** Each end checks as soon as it can, and the two shake hands once both do. */
    private startChecking(): void {
        if (this.isChecking || !this.hasRemoteCandidate || this.signalingState !== 'stable') {
            return;
        }
        this.isChecking = true;
        this.changeConnection('connecting');
        this.watchLiveness();
        const { peer } = this;
        if (peer?.peer === this && peer.isChecking) {
            this.shakeHands(peer, HANDSHAKE_TRIPS);
        }
    }

    private shakeHands(peer: SimulatedPeerConnection, tripsLeft: number): void {
        if (tripsLeft === 0) {
            this.realm.clock.schedule(this.peers.times.handshakeMs, () => this.openChannels(peer));
            return;
        }
        const [from, to]: readonly [SimulatedPeerConnection, SimulatedPeerConnection] = tripsLeft % 2 === 0
            ? [this, peer]
            : [peer, this];
        from.sendUntilArrived(to, () => {
            to.lastArrivalAtMs = to.realm.clock.nowMs();
            // The first packet of the two is a check, and no answer to one.
            to.wasAnswered ||= tripsLeft < HANDSHAKE_TRIPS;
            this.shakeHands(peer, tripsLeft - 1);
        });
    }

    private openChannels(peer: SimulatedPeerConnection): void {
        if (![this, peer].every((end) => end.getCanAnswer())) {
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
                answerer.acceptChannel(channel, offerer);
                channel.open(offerer.createOutgoing(channel, answerer));
            }
        }
    }

    /** Measured in Chromium: it opens here at once, and the other end learns of it by the first packet on it. */
    private openLateChannel(channel: SimulatedDataChannel): void {
        if (channel.readyState === 'connecting' && this.peer !== undefined) {
            const outgoing = this.createOutgoing(channel, this.peer);
            channel.open(outgoing);
            outgoing.send({ kind: 'open' }, CONTROL_MESSAGE_BYTES);
        }
    }

    private acceptChannel(remote: SimulatedDataChannel, offerer: SimulatedPeerConnection): void {
        const accepted = new this.DataChannel(this, remote.label, this.channels.size);
        this.channels.set(accepted.id, accepted);
        this.channelByRemote.set(remote, accepted);
        offerer.channelByRemote.set(accepted, remote);
        accepted.open(this.createOutgoing(accepted, offerer));
        this.tellLocally(this, Object.assign(new Event('datachannel'), { channel: accepted }));
    }

    private createOutgoing(
        from: SimulatedDataChannel,
        receiver: SimulatedPeerConnection
    ): SimulatedOrderedChannel<ChannelMessage> {
        const { clock } = this.realm;
        return new SimulatedOrderedChannel({
            clock,
            network: this.peers.network,
            linkName: `${this.id}>${receiver.id}`,
            answerLinkName: `${receiver.id}>${this.id}`,
            canReceive: () => receiver.sctp?.state === 'connected',
            deliver: (message) => receiver.realm.arrive(() => receiver.acceptMessage(message, from, this)),
            onQueueDrained: () => from.tellWhenDrained(),
            onPacketArrived: (side) => {
                (side === 'sender' ? this : receiver).lastArrivalAtMs = clock.nowMs();
            }
        });
    }

    private acceptMessage(
        message: ChannelMessage,
        remote: SimulatedDataChannel,
        sender: SimulatedPeerConnection
    ): void {
        switch (message.kind) {
            case 'open':
                this.acceptChannel(remote, sender);
                break;
            case 'text':
                this.channelByRemote.get(remote)!.accept(message.text);
                break;
            case 'close':
                this.channelByRemote.get(remote)!.acceptClosing();
                break;
        }
    }

    private sendPacketTo(peer: SimulatedPeerConnection, arrive: () => void): void {
        this.peers.network.sendDatagram({
            linkName: `${this.id}>${peer.id}`,
            sizeBytes: HANDSHAKE_PACKET_BYTES,
            arrive
        });
    }

    /** A packet of the handshake, repeated until it arrives or one of the two ends is gone. */
    private sendUntilArrived(peer: SimulatedPeerConnection, arrive: () => void): void {
        let hasArrived = false;
        const send = (): void => {
            if (hasArrived || ![this, peer].every((end) => end.getCanAnswer())) {
                return;
            }
            this.sendPacketTo(peer, () => {
                if (!hasArrived && peer.getCanAnswer()) {
                    hasArrived = true;
                    arrive();
                }
            });
            this.realm.clock.schedule(HANDSHAKE_RESEND_MS, send);
        };
        send();
    }

    private getCanAnswer(): boolean {
        return this.isChecking && this.connectionState !== 'closed' && this.connectionState !== 'failed';
    }

    /** Checks the link as a browser does, with a packet and its answer; needless while no packet can be lost. */
    private watchLiveness(): void {
        const startedAtMs = this.realm.clock.nowMs();
        this.lastArrivalAtMs = startedAtMs;
        const check = (): void => {
            if (this.connectionState === 'closed' || this.connectionState === 'failed') {
                return;
            }
            this.realm.schedule(LIVENESS_CHECK_MS, check);
            const nowMs = this.realm.clock.nowMs();
            if (this.peer?.getCanAnswer()) {
                this.checkLink(this.peer, nowMs);
            }
            this.changeConnection(this.computeLinkState(nowMs, startedAtMs));
        };
        this.realm.schedule(LIVENESS_CHECK_MS, check);
    }

    private computeLinkState(nowMs: number, startedAtMs: number): RTCPeerConnectionState {
        if (!this.wasAnswered) {
            return nowMs - startedAtMs >= FAILED_UNANSWERED_AFTER_MS ? 'failed' : 'connecting';
        }
        const silentMs = nowMs - this.lastArrivalAtMs;
        if (silentMs > DISCONNECTED_AFTER_MS) {
            return silentMs > FAILED_AFTER_MS ? 'failed' : 'disconnected';
        }
        return this.sctp === null ? 'connecting' : 'connected';
    }

    private checkLink(peer: SimulatedPeerConnection, sentAtMs: number): void {
        const { network } = this.peers;
        if (!network.getIsImpaired()) {
            this.lastArrivalAtMs = sentAtMs;
            return;
        }
        network.sendDatagram({
            linkName: `${this.id}>${peer.id}`,
            sizeBytes: LIVENESS_PACKET_BYTES,
            arrive: () =>
                peer.getCanAnswer() && network.sendDatagram({
                    linkName: `${peer.id}>${this.id}`,
                    sizeBytes: LIVENESS_PACKET_BYTES,
                    arrive: () => {
                        this.lastArrivalAtMs = this.realm.clock.nowMs();
                        this.roundTripMs = this.lastArrivalAtMs - sentAtMs;
                    }
                })
        });
    }
}
