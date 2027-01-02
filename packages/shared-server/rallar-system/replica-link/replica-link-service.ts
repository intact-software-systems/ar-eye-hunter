import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import {
    decodeReplicaLinkFrame,
    encodeReplicaLinkDirectMessage,
    encodeReplicaLinkFrame,
    encodeReplicaLinkNotice,
    readReplicaLinkHelloSender,
    REPLICA_LINK_CLOSE,
    REPLICA_LINK_MAX_FRAME_BYTES,
    REPLICA_LINK_MAX_MESSAGE_FRAME_BYTES,
    REPLICA_LINK_PROTOCOL_VERSION,
    type ReplicaLinkDirectMessage,
    type ReplicaLinkDirectMessageKind,
    type ReplicaLinkFrame,
    type ReplicaLinkMessageFrame,
    type ReplicaLinkReceivedDirectMessage,
    type ReplicaLinkReceivedNotice
} from './replica-link-frame.ts';
import type { ReplicaLinkIdentityPort, ReplicaLinkProofRefusal } from './replica-link-identity-port.ts';
import type {
    ReplicaLinkListener,
    ReplicaLinkPeerClaim,
    ReplicaLinkSocket,
    ReplicaLinkSocketEvents,
    ReplicaLinkSocketPort,
    ReplicaLinkTlsMaterial,
    ReplicaLinkTransportIdentity
} from './replica-link-socket-port.ts';
import type { ReplicaLinkState, ReplicaLinkTiming } from './replica-link-state.ts';
import {
    REPLICA_LINK_MAX_UNANSWERED_BYTES,
    REPLICA_LINK_MAX_UNANSWERED_BYTES_FOR_FAST
} from './replica-link-unanswered-bytes.ts';
import { ReplicaLink, type ReplicaLinkEncodedMessage, type ReplicaLinkSendOutcome } from './replica-link.ts';
import { resolveReplicaLinkDialer } from './resolve-replica-link-dialer.ts';

/**
 * How many accepted connections may wait for their hello or their verifier at once; one more is closed as busy.
 * A process has one inbound link per peer that dials it, and a peer opens its next connection only after the
 * last one ended, so 16 is room for a fleet several times today's three processes and still bounds what
 * anything that reaches the port can hold open.
 */
export const REPLICA_LINK_MAX_UNADMITTED_CONNECTIONS = 16;

/**
 * Why this end closed an inbound connection that never became a link. A peer that closed its own connection, and
 * a connection closed because the service stopped, are not refusals. A connection TLS refused never reaches the
 * service and is not counted here.
 */
export type ReplicaLinkRefusalCause =
    /** More connections were waiting to be admitted than the bound allows. */
    | 'busy'
    /** No hello, or no answer of the verifier, within the heartbeat timeout. */
    | 'silent'
    /** The first frame was not a hello of this version for this process from its dialing end. */
    | 'hello-refused'
    /** The hello claimed a stream id this process was not told about: with peers read from lease rows, one without a valid lease. */
    | 'unknown-peer'
    /** The certificate was not one of the link authority within its dates, or its key did not sign this handshake. */
    | 'proof-refused'
    /** The verifier refused the claim, or failed. */
    | 'verifier-refused'
    /** A frame other than the one the handshake waits for, or any frame while the verifier was asked. */
    | 'out-of-turn'
    /** A frame over the size bound, seen here or reported by the transport as its reason to close. */
    | 'frame-too-large';

/** What became of one direct message: on how many links it was sent, and on how many it was dropped, by reason. */
export type ReplicaLinkSendOutcomes = Readonly<Record<ReplicaLinkSendOutcome | 'too-large', number>>;

/** What became of the notices, one for each link. None is too large: a link's frame holds far more than any of them. */
export type ReplicaLinkNoticeOutcomes = Readonly<Record<ReplicaLinkSendOutcome, number>>;

/** Up to how many unanswered bytes a link still takes a message of each kind. */
const MAX_UNANSWERED_BYTES: Readonly<Record<ReplicaLinkMessageFrame['kind'], number>> = {
    signal: REPLICA_LINK_MAX_UNANSWERED_BYTES,
    notice: REPLICA_LINK_MAX_UNANSWERED_BYTES,
    fast: REPLICA_LINK_MAX_UNANSWERED_BYTES_FOR_FAST
};

/** Notices count to a share of their own of what a link has unanswered. */
const NOTICE_SENDER_ID = '';

/** The WebSocket close code of a transport that closed a connection for a message over its bound. */
const MESSAGE_TOO_BIG = 1009;

export namespace ReplicaLinkService {
    export interface Config {
        /** This process's incarnation: the id of its topology delivery stream. */
        readonly streamId: string;
        readonly listen: {
            readonly hostname: string;
            readonly port: number;
        };
        readonly tls: ReplicaLinkTlsMaterial;
        readonly timing: ReplicaLinkTiming;
    }

    export interface Dependencies {
        readonly sockets: ReplicaLinkSocketPort;
        /** Elapsed timers; see `ReplicaLinkState`. */
        readonly timers: Timers;
        /** A number in [0, 1); see `ReplicaLink.Dependencies`. */
        readonly random: () => number;
        /** Proves this host to the ends it dials and checks the hosts that dial it. */
        readonly identity: ReplicaLinkIdentityPort;
        /**
         * Whether the peer that claims this stream id, with the certificate it showed, may hold a link; asked
         * on both ends of every handshake, and only for a stream id this process was told about. On the accepting
         * end the certificate is the one whose key the peer proved. A rejection counts as a refusal.
         */
        readonly verifyPeer: (claim: ReplicaLinkPeerClaim) => Promise<boolean>;
        /**
         * Called once per proof this end refused, with the stream id the hello claimed and what was wrong: the
         * dialing end is told only that it was refused, so this is where an operator reads why.
         */
        readonly onProofRefused: (refusal: ReplicaLinkService.ProofRefusal) => void;
        /** Called once per change of a link's status or of the reason it is down. */
        readonly onLinkStateChanged: (state: ReplicaLinkState) => void;
    }

    export interface ProofRefusal {
        readonly peerStreamId: string;
        readonly cause: ReplicaLinkProofRefusal;
    }

    export interface Peer {
        readonly streamId: string;
        /** Where the peer's link listener is reached, in the form the socket port dials. */
        readonly address: string;
    }
}

/**
 * An accepted connection on its way to a link: it waits for the hello, then for the certificate and the proof that
 * answer this end's challenge, then for the verifier.
 */
interface UnadmittedConnection {
    phase: 'awaiting-hello' | 'awaiting-certificate' | 'awaiting-proof' | 'verifying' | 'admitted' | 'closed';
    /** The stream id the hello claimed, and the challenge it was answered with. */
    claim: { readonly streamId: string; readonly nonce: string; } | undefined;
    certificate: string | undefined;
    /** The link's events, once admitted. */
    events: ReplicaLinkSocketEvents | undefined;
    readonly cancelTimeout: () => void;
}

/**
 * This process's links to the other API processes, one per peer. It listens for the peers that dial it, dials the
 * others, says which links are up, and carries direct messages (RTC signals and fast messages) and notices, those of the session route
 * (D1420) and the public views of rooms (RM20): each goes over every link (D1258), or is dropped where the link cannot take it now (D1259).
 */
export class ReplicaLinkService {
    private readonly config: ReplicaLinkService.Config;
    private readonly dependencies: ReplicaLinkService.Dependencies;
    private readonly links = new Map<string, ReplicaLink>();
    private readonly unadmitted = new Map<ReplicaLinkSocket, UnadmittedConnection>();
    private readonly refusalCounts: Record<ReplicaLinkRefusalCause, number> = {
        busy: 0,
        silent: 0,
        'hello-refused': 0,
        'unknown-peer': 0,
        'proof-refused': 0,
        'verifier-refused': 0,
        'out-of-turn': 0,
        'frame-too-large': 0
    };
    private readonly proofRefusalCounts: Record<ReplicaLinkProofRefusal, number> = {
        'not-a-certificate': 0,
        'wrong-authority': 0,
        'not-yet-valid': 0,
        expired: 0,
        'bad-signature': 0
    };
    private readonly noticeOutcomes = { sent: 0, 'link-down': 0, 'link-full': 0 };
    private readonly directMessageListeners: Readonly<
        Record<ReplicaLinkDirectMessageKind, Array<(message: ReplicaLinkReceivedDirectMessage) => void>>
    > = { signal: [], fast: [] };
    private readonly noticeListeners: Array<(notice: ReplicaLinkReceivedNotice) => void> = [];
    private listener: ReplicaLinkListener | undefined;
    private stopped = false;

    constructor(config: ReplicaLinkService.Config, dependencies: ReplicaLinkService.Dependencies) {
        this.config = config;
        this.dependencies = dependencies;
    }

    async start(): Promise<void> {
        this.listener = await this.dependencies.sockets.listen({
            hostname: this.config.listen.hostname,
            port: this.config.listen.port,
            tls: this.config.tls,
            maxFrameBytes: REPLICA_LINK_MAX_MESSAGE_FRAME_BYTES,
            onSocket: (socket, identity) => this.awaitHello(socket, identity)
        });
    }

    /**
     * Replaces the peers: a new one gets its link, the link to one no longer named is closed and forgotten, and
     * one named with another address gets a new link to that address. This process's own id is never a peer. A
     * stopped service keeps what it has.
     */
    setPeers(peers: readonly ReplicaLinkService.Peer[]): void {
        if (this.stopped) {
            return;
        }
        const addresses = new Map(peers.map((peer) => [peer.streamId, peer.address]));
        for (const [peerStreamId, link] of this.links) {
            if (addresses.get(peerStreamId) !== link.peerAddress) {
                link.stop();
                this.links.delete(peerStreamId);
            }
        }
        for (const peer of peers) {
            if (!this.links.has(peer.streamId) && peer.streamId !== this.config.streamId) {
                this.links.set(peer.streamId, this.startLink(peer));
            }
        }
    }

    /**
     * Calls `listener` for each direct message of the kind a peer sent, in the order of its link. One that arrives
     * before is lost.
     */
    onDirectMessageDo(
        kind: ReplicaLinkDirectMessageKind,
        listener: (message: ReplicaLinkReceivedDirectMessage) => void
    ): void {
        this.directMessageListeners[kind].push(listener);
    }

    /** Offers the message to every link at once and waits for none. */
    sendDirectMessage(message: ReplicaLinkDirectMessage): ReplicaLinkSendOutcomes {
        return this.sendOnEveryLink(
            encodeReplicaLinkDirectMessage(message),
            { senderId: message.message.id.senderId, maxUnansweredBytes: MAX_UNANSWERED_BYTES[message.kind] }
        );
    }

    /** Calls `listener` for each notice a peer sent, in the order of its link. A notice that arrives before is lost. */
    onNoticeDo(listener: (notice: ReplicaLinkReceivedNotice) => void): void {
        this.noticeListeners.push(listener);
    }

    /** Offers the notice to every link at once and waits for none. */
    sendNotice(notice: object): void {
        this.offerNotice(notice, { senderId: NOTICE_SENDER_ID, maxUnansweredBytes: MAX_UNANSWERED_BYTES.notice });
    }

    /**
     * As `sendNotice`, for a notice that the next one of its source makes up for. It gives way on a link that fills up, as
     * a fast message does, and one source cannot take all the room of the others.
     */
    sendReplaceableNotice(notice: object, sourceId: string): void {
        this.offerNotice(notice, { senderId: sourceId, maxUnansweredBytes: MAX_UNANSWERED_BYTES.fast });
    }

    private offerNotice(
        notice: object,
        share: Pick<ReplicaLinkEncodedMessage, 'senderId' | 'maxUnansweredBytes'>
    ): void {
        const outcomes = this.sendOnEveryLink(encodeReplicaLinkNotice(notice), share);
        this.noticeOutcomes.sent += outcomes.sent;
        this.noticeOutcomes['link-down'] += outcomes['link-down'];
        this.noticeOutcomes['link-full'] += outcomes['link-full'];
    }

    /** What became of every notice since this service started, one for each link it was offered to. */
    getNoticeOutcomes(): ReplicaLinkNoticeOutcomes {
        return { ...this.noticeOutcomes };
    }

    getLinkStates(): readonly ReplicaLinkState[] {
        return [...this.links.values()].map((link) => link.getState());
    }

    /** Whether every link carries messages both ways, or has a peer that nobody answers for. */
    isSettled(): boolean {
        return [...this.links.values()].every((link) => link.isSettled());
    }

    /** How many inbound connections this service refused since it started, by cause. */
    getRefusalCounts(): Readonly<Record<ReplicaLinkRefusalCause, number>> {
        return { ...this.refusalCounts };
    }

    /** Of the refusals counted as `proof-refused`: how many for each thing that was wrong with the proof. */
    getProofRefusalCounts(): Readonly<Record<ReplicaLinkProofRefusal, number>> {
        return { ...this.proofRefusalCounts };
    }

    /** Closes every link and connection and stops listening; the links stay readable as stopped. */
    async stop(): Promise<void> {
        this.stopped = true;
        for (const socket of [...this.unadmitted.keys()]) {
            this.endUnadmitted(socket, REPLICA_LINK_CLOSE.stopped);
        }
        for (const link of this.links.values()) {
            link.stop();
        }
        await this.listener?.stop();
        this.listener = undefined;
    }

    private sendOnEveryLink(
        text: string,
        share: Pick<ReplicaLinkEncodedMessage, 'senderId' | 'maxUnansweredBytes'>
    ): ReplicaLinkSendOutcomes {
        const outcomes = { sent: 0, 'link-down': 0, 'link-full': 0, 'too-large': 0 };
        const encoded = { text, bytes: computeUtf8ByteLength(text), ...share };
        for (const link of this.links.values()) {
            const outcome = encoded.bytes > REPLICA_LINK_MAX_MESSAGE_FRAME_BYTES
                ? 'too-large'
                : link.send(encoded);
            outcomes[outcome] += 1;
        }
        return outcomes;
    }

    private startLink(peer: ReplicaLinkService.Peer): ReplicaLink {
        const link = new ReplicaLink(
            {
                ownStreamId: this.config.streamId,
                peerStreamId: peer.streamId,
                peerAddress: peer.address,
                tls: this.config.tls,
                timing: this.config.timing
            },
            {
                dial: (input) => this.dependencies.sockets.dial(input),
                timers: this.dependencies.timers,
                random: this.dependencies.random,
                prove: (subject) => this.dependencies.identity.prove(subject),
                verifyPeer: this.dependencies.verifyPeer,
                onMessage: (message) => this.deliver(peer.streamId, message),
                onStateChanged: this.dependencies.onLinkStateChanged
            }
        );
        link.start();
        return link;
    }

    private deliver(peerStreamId: string, received: ReplicaLinkMessageFrame): void {
        if (received.kind === 'notice') {
            this.noticeListeners.forEach((listener) => listener({ peerStreamId, notice: received.notice }));
            return;
        }
        const { kind, scope, recipientSessionIds, message } = received;
        this.directMessageListeners[kind].forEach((listener) =>
            listener({ peerStreamId, scope, recipientSessionIds, message })
        );
    }

    /** An accepted connection belongs to no link until its first frame is a hello this end admits. */
    private awaitHello(socket: ReplicaLinkSocket, identity: ReplicaLinkTransportIdentity): ReplicaLinkSocketEvents {
        if (this.stopped || this.unadmitted.size >= REPLICA_LINK_MAX_UNADMITTED_CONNECTIONS) {
            this.refusalCounts.busy += this.stopped ? 0 : 1;
            socket.close(this.stopped ? REPLICA_LINK_CLOSE.stopped : REPLICA_LINK_CLOSE.busy, '');
            return { onText: () => {}, onClose: () => {} };
        }
        const connection: UnadmittedConnection = {
            phase: 'awaiting-hello',
            claim: undefined,
            certificate: undefined,
            events: undefined,
            cancelTimeout: this.dependencies.timers.schedule(
                () => this.refuseUnadmitted(socket, 'silent'),
                this.config.timing.heartbeatTimeoutMs
            )
        };
        this.unadmitted.set(socket, connection);
        return {
            onText: (text) => this.readUnadmitted(socket, connection, identity, text),
            onClose: (code) => {
                connection.events?.onClose(code);
                this.refusalCounts['frame-too-large'] += code === MESSAGE_TOO_BIG && this.unadmitted.has(socket)
                    ? 1
                    : 0;
                this.endUnadmitted(socket, undefined);
            }
        };
    }

    /**
     * The handshake of an accepted connection, one frame at a time: a hello this end may admit is answered with a
     * challenge, then come the certificate and the proof, in that order. Any other frame is out of turn.
     */
    private readUnadmitted(
        socket: ReplicaLinkSocket,
        connection: UnadmittedConnection,
        identity: ReplicaLinkTransportIdentity,
        text: string
    ): void {
        if (connection.phase === 'admitted') {
            connection.events?.onText(text);
            return;
        }
        if (text.length > REPLICA_LINK_MAX_FRAME_BYTES) {
            this.refuseUnadmitted(socket, 'frame-too-large');
            return;
        }
        const frame = decodeReplicaLinkFrame(text);
        if (connection.phase === 'awaiting-hello') {
            this.challenge(socket, connection, frame);
        }
        else if (connection.phase === 'awaiting-certificate' && frame?.kind === 'certificate') {
            connection.certificate = frame.certificate;
            connection.phase = 'awaiting-proof';
        }
        else if (connection.phase === 'awaiting-proof' && frame?.kind === 'proof') {
            connection.phase = 'verifying';
            void this.admit(socket, connection, identity, frame.signature);
        }
        else {
            this.refuseUnadmitted(socket, 'out-of-turn');
            this.links.get(connection.claim?.streamId ?? '')?.refuse();
        }
    }

    /**
     * Answers with a challenge a hello that names this process as its target and comes from a peer this process
     * was told about and is the dialing end of. Anything else closes the connection as refused.
     */
    private challenge(
        socket: ReplicaLinkSocket,
        connection: UnadmittedConnection,
        frame: ReplicaLinkFrame | undefined
    ): void {
        const streamId = this.readDialerStreamId(frame);
        if (streamId === undefined) {
            this.refuseUnadmitted(socket, 'hello-refused');
            return;
        }
        if (!this.links.has(streamId)) {
            this.refuseUnadmitted(socket, 'unknown-peer');
            return;
        }
        connection.claim = { streamId, nonce: this.dependencies.identity.createNonce() };
        connection.phase = 'awaiting-certificate';
        socket.send(encodeReplicaLinkFrame({ kind: 'challenge', nonce: connection.claim.nonce }));
    }

    /**
     * Admits the peer whose certificate and proof answer this connection's challenge and whose claim, with that
     * certificate, the verifier accepts. The connection may have closed, timed out or been stopped while
     * the verifier was asked; it is then left.
     */
    private async admit(
        socket: ReplicaLinkSocket,
        connection: UnadmittedConnection,
        identity: ReplicaLinkTransportIdentity,
        signature: string
    ): Promise<void> {
        const { claim, certificate } = connection;
        if (claim === undefined || certificate === undefined) {
            return;
        }
        const link = this.links.get(claim.streamId);
        const proof = this.dependencies.identity.check(
            {
                protocolVersion: REPLICA_LINK_PROTOCOL_VERSION,
                dialerStreamId: claim.streamId,
                acceptorStreamId: this.config.streamId,
                nonce: claim.nonce
            },
            { certificate, signature }
        );
        if (proof.status === 'refused') {
            this.proofRefusalCounts[proof.cause] += 1;
            this.refuseUnadmitted(socket, 'proof-refused');
            link?.refuse();
            this.dependencies.onProofRefused({ peerStreamId: claim.streamId, cause: proof.cause });
            return;
        }
        const transport = { remoteAddress: identity.remoteAddress, certificate };
        const accepted = await this.dependencies.verifyPeer({ streamId: claim.streamId, transport }).catch(() => false);
        if (connection.phase !== 'verifying') {
            return;
        }
        if (accepted && link !== undefined && this.links.get(claim.streamId) === link) {
            connection.cancelTimeout();
            this.unadmitted.delete(socket);
            connection.phase = 'admitted';
            connection.events = link.acceptSocket(socket);
            return;
        }
        this.refuseUnadmitted(socket, 'verifier-refused');
        link?.refuse();
    }

    /** The sender of a hello of this protocol version, for this process, from the end that dials. */
    private readDialerStreamId(hello: ReplicaLinkFrame | undefined): string | undefined {
        const { streamId } = this.config;
        const sender = readReplicaLinkHelloSender(hello, streamId);
        return sender !== undefined && resolveReplicaLinkDialer(streamId, sender) === sender ? sender : undefined;
    }

    private refuseUnadmitted(socket: ReplicaLinkSocket, cause: ReplicaLinkRefusalCause): void {
        if (this.unadmitted.has(socket)) {
            this.refusalCounts[cause] += 1;
            this.endUnadmitted(socket, cause === 'silent' ? REPLICA_LINK_CLOSE.silent : REPLICA_LINK_CLOSE.refused);
        }
    }

    /** Forgets a connection that is not a link's, closing it when a code is given. */
    private endUnadmitted(socket: ReplicaLinkSocket, closeCode: number | undefined): void {
        const connection = this.unadmitted.get(socket);
        if (connection === undefined) {
            return;
        }
        connection.cancelTimeout();
        connection.phase = 'closed';
        this.unadmitted.delete(socket);
        if (closeCode !== undefined) {
            socket.close(closeCode, '');
        }
    }
}
