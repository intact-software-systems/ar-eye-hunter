import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import {
    decodeReplicaLinkFrame,
    encodeReplicaLinkFrame,
    isReplicaLinkMessage,
    readReplicaLinkHelloSender,
    REPLICA_LINK_CLOSE,
    REPLICA_LINK_MAX_FRAME_BYTES,
    REPLICA_LINK_MAX_MESSAGE_FRAME_BYTES,
    REPLICA_LINK_PROTOCOL_VERSION,
    type ReplicaLinkControlFrame,
    type ReplicaLinkFrame,
    type ReplicaLinkMessageFrame
} from './replica-link-frame.ts';
import { ReplicaLinkHeartbeat } from './replica-link-heartbeat.ts';
import type { ReplicaLinkCredential, ReplicaLinkProofSubject } from './replica-link-identity-port.ts';
import type {
    ReplicaLinkDialInput,
    ReplicaLinkPeerClaim,
    ReplicaLinkSocket,
    ReplicaLinkSocketEvents,
    ReplicaLinkTlsMaterial,
    ReplicaLinkTransportIdentity
} from './replica-link-socket-port.ts';
import {
    isSameReplicaLinkCondition,
    type ReplicaLinkDownReason,
    type ReplicaLinkState,
    type ReplicaLinkTiming
} from './replica-link-state.ts';
import { REPLICA_LINK_PING_AFTER_BYTES } from './replica-link-unanswered-bytes.ts';
import { resolveReplicaLinkDialer } from './resolve-replica-link-dialer.ts';

/** What became of one message on one link: `link-down` and `link-full` say it was dropped there. */
export type ReplicaLinkSendOutcome = 'sent' | 'link-down' | 'link-full';

/** A direct message or a notice as it is sent. */
export interface ReplicaLinkEncodedMessage {
    readonly text: string;
    /** The size of `text` as it is sent. */
    readonly bytes: number;
    /** Whose share of the unanswered bytes it counts to. */
    readonly senderId: string;
    /** It is dropped when it would bring the link's unanswered bytes above this. */
    readonly maxUnansweredBytes: number;
}

export namespace ReplicaLink {
    export interface Config {
        readonly ownStreamId: string;
        readonly peerStreamId: string;
        readonly peerAddress: string;
        readonly tls: ReplicaLinkTlsMaterial;
        readonly timing: ReplicaLinkTiming;
    }

    export interface Dependencies {
        /** May throw for an address the runtime cannot dial; the link then counts a failed connect. */
        readonly dial: (input: ReplicaLinkDialInput) => ReplicaLinkSocket;
        readonly timers: Timers;
        /** A number in [0, 1) that spreads the waits of ends that lost their links at the same moment. */
        readonly random: () => number;
        /** This end's certificate and its key's signature over a handshake; asked when the accepting end challenges. */
        readonly prove: (subject: ReplicaLinkProofSubject) => ReplicaLinkCredential;
        /** A rejection counts as a refusal. An answer that comes after the handshake's time is not used. */
        readonly verifyPeer: (claim: ReplicaLinkPeerClaim) => Promise<boolean>;
        /** Called for each direct message and notice the peer sent, in the order it sent them. */
        readonly onMessage: (message: ReplicaLinkMessageFrame) => void;
        /** Called once per change of status or of the reason a link is down. */
        readonly onStateChanged: (state: ReplicaLinkState) => void;
    }
}

/**
 * Where the dialing end's connection stands: opening, waiting for the peer's hello, waiting for the verifier's
 * answer, or carrying the link. The accepting end's connection is `up` from the moment the service hands it over.
 */
type ReplicaLinkPhase = 'idle' | 'connecting' | 'awaiting-answer' | 'verifying' | 'up';

/**
 * This process's end of its one link to one peer. The end that dials (see `resolveReplicaLinkDialer`) opens the
 * connection and opens it again after a loss; the other end only takes the connection the service admitted. The
 * transport says nothing when a peer freezes, so silence for the heartbeat timeout is the only sign the link is down.
 */
export class ReplicaLink {
    readonly peerAddress: string;
    private readonly config: ReplicaLink.Config;
    private readonly dependencies: ReplicaLink.Dependencies;
    private readonly dials: boolean;
    private readonly reconnectBackoff: FailureBackoff;
    private hasBeenUp = false;
    private state: ReplicaLinkState;
    private phase: ReplicaLinkPhase = 'idle';
    private socket: ReplicaLinkSocket | undefined;
    /** Counts this end's connections; an event or an answer of an earlier connection is ignored. */
    private connection = 0;
    /** What the transport knew of the peer when the dialed connection opened. */
    private transport: ReplicaLinkTransportIdentity = { remoteAddress: undefined, certificate: undefined };
    /**
     * Whether the peer takes messages on the current connection. The accepting end is up as soon as it said hello,
     * while the dialing end still asks its verifier and would end the connection at one. The dialing end pings
     * once it is up, so a ping is the sign; a pong is none, as the dialing end answers pings before that.
     */
    private peerTakesMessages = false;
    /** Runs while the current connection is up. */
    private heartbeat: ReplicaLinkHeartbeat | undefined;
    /** Whether this end has signed the challenge of the current connection; it signs one. */
    private proved = false;
    /** The timers of the current connection: the handshake's deadline, then the stable mark. */
    private cancelConnectionTimers: Array<() => void> = [];
    private cancelRedial: (() => void) | undefined;
    private stopped = false;

    constructor(config: ReplicaLink.Config, dependencies: ReplicaLink.Dependencies) {
        this.config = config;
        this.dependencies = dependencies;
        this.peerAddress = config.peerAddress;
        this.dials = resolveReplicaLinkDialer(config.ownStreamId, config.peerStreamId) === config.ownStreamId;
        this.reconnectBackoff = new FailureBackoff(config.timing.reconnectBackoff);
        this.state = this.toDownState('not-connected');
    }

    getState(): ReplicaLinkState {
        return this.state.status === 'up'
            ? { ...this.state, roundTripMs: this.heartbeat?.getRoundTripMs() }
            : this.state;
    }

    /**
     * Whether nothing more is to be waited for: messages pass both ways, or nobody answers at the peer's address. The
     * dialing end knows that the peer sends too once the peer answered its first ping, the sign the peer waits for.
     */
    isSettled(): boolean {
        const carriesBothWays = this.dials ? this.heartbeat?.getRoundTripMs() !== undefined : this.peerTakesMessages;
        return carriesBothWays || (this.state.status === 'down' && this.state.reason === 'connect-failed');
    }

    /** Opens the connection when this end is the one that dials; the other end waits. */
    start(): void {
        if (this.dials) {
            this.dial();
        }
    }

    /**
     * Takes a connection the service admitted and answers its hello. A link that is up on an earlier connection
     * is reported down as superseded first: the dialing end opens a new connection when it lost the old one, and
     * this end may not have noticed yet.
     */
    acceptSocket(socket: ReplicaLinkSocket): ReplicaLinkSocketEvents {
        const replacesLiveLink = this.phase === 'up';
        this.release(REPLICA_LINK_CLOSE.superseded);
        if (replacesLiveLink) {
            this.setState(this.toDownState('superseded'));
        }
        const connection = this.connection;
        this.socket = socket;
        this.sendFrame(this.toHello());
        this.raise();
        return this.toSocketEvents(connection);
    }

    /** Records that this end refused the peer's connection; a link that is up on another connection stays up. */
    refuse(): void {
        if (this.phase !== 'up' && !this.stopped) {
            this.setState(this.toDownState('identity-refused'));
        }
    }

    /** Sends one encoded message, or drops it; it never waits and nothing is kept for later. */
    send({ text, bytes, senderId, maxUnansweredBytes }: ReplicaLinkEncodedMessage): ReplicaLinkSendOutcome {
        if (this.heartbeat === undefined || !this.peerTakesMessages) {
            return 'link-down';
        }
        if (!this.heartbeat.unanswered.hasRoomFor(senderId, bytes, maxUnansweredBytes)) {
            return 'link-full';
        }
        this.socket?.send(text);
        this.heartbeat.recordSent(senderId, bytes);
        return 'sent';
    }

    stop(): void {
        this.stopped = true;
        this.cancelRedial?.();
        this.cancelRedial = undefined;
        this.release(REPLICA_LINK_CLOSE.stopped);
        this.setState(this.toDownState('stopped'));
    }

    private dial(): void {
        this.cancelRedial = undefined;
        const connection = this.connection;
        this.phase = 'connecting';
        this.cancelConnectionTimers.push(
            this.dependencies.timers.schedule(
                () => this.endLateHandshake(connection),
                this.config.timing.heartbeatTimeoutMs
            )
        );
        try {
            this.socket = this.dependencies.dial({
                address: this.config.peerAddress,
                tls: this.config.tls,
                onOpen: (identity) => this.sendHelloOnOpen(connection, identity),
                events: this.toSocketEvents(connection)
            });
        }
        catch {
            this.drop('connect-failed', undefined);
        }
    }

    /** The connect, the peer's hello and the verifier's answer share one bound, so none of them can hold a dial open. */
    private endLateHandshake(connection: number): void {
        if (connection === this.connection && this.phase !== 'up') {
            this.drop(this.phase === 'connecting' ? 'connect-failed' : 'handshake-timeout', REPLICA_LINK_CLOSE.silent);
        }
    }

    private sendHelloOnOpen(connection: number, identity: ReplicaLinkTransportIdentity): void {
        if (connection === this.connection && this.phase === 'connecting') {
            this.phase = 'awaiting-answer';
            this.transport = identity;
            this.sendFrame(this.toHello());
        }
    }

    private toSocketEvents(connection: number): ReplicaLinkSocketEvents {
        const whileCurrent = <T>(run: (event: T) => void) => (event: T): void => {
            if (connection === this.connection) {
                run(event);
            }
        };
        return {
            onText: whileCurrent((text) => this.readFrame(connection, text)),
            onClose: whileCurrent((code) => this.drop(this.toCloseReason(code), undefined))
        };
    }

    private readFrame(connection: number, text: string): void {
        if (this.heartbeat?.endWhenSilent() === true) {
            return;
        }
        const maxFrameBytes = this.phase === 'up' ? REPLICA_LINK_MAX_MESSAGE_FRAME_BYTES : REPLICA_LINK_MAX_FRAME_BYTES;
        const frame = text.length > maxFrameBytes ? undefined : decodeReplicaLinkFrame(text);
        if (this.phase === 'awaiting-answer' && frame !== undefined) {
            this.readAnswer(connection, frame);
        }
        else if (this.phase === 'up' && isReplicaLinkMessage(frame)) {
            this.heartbeat?.recordHeard();
            this.dependencies.onMessage(frame);
        }
        else if (frame?.kind === 'ping') {
            this.peerTakesMessages = this.phase === 'up';
            this.heartbeat?.recordHeard();
            this.sendFrame({ kind: 'pong', sentAtMs: frame.sentAtMs });
        }
        else if (frame?.kind === 'pong') {
            this.heartbeat?.recordPong(frame.sentAtMs);
        }
        else {
            this.drop('protocol-error', REPLICA_LINK_CLOSE.refused);
        }
    }

    /**
     * The dialing end's half of the handshake. A challenge is answered with this end's certificate and proof, in
     * two frames so that each fits the frame bound, and once: a second challenge on the connection is out of turn,
     * so no peer has this end sign more than one proof per connection. The answer after that must be the hello of
     * this pair before the verifier is asked. While it is asked the accepting end already pings, and those pings
     * are answered; a second hello is out of turn and ends the connection.
     */
    private readAnswer(connection: number, frame: ReplicaLinkFrame): void {
        if (frame.kind === 'challenge') {
            this.answerChallenge(frame.nonce);
            return;
        }
        if (readReplicaLinkHelloSender(frame, this.config.ownStreamId) !== this.config.peerStreamId) {
            this.drop('identity-refused', REPLICA_LINK_CLOSE.refused);
            return;
        }
        this.phase = 'verifying';
        const claim = { streamId: this.config.peerStreamId, transport: this.transport };
        void this.dependencies.verifyPeer(claim).then((accepted) => accepted, () => false).then((accepted) => {
            if (connection !== this.connection || this.phase !== 'verifying') {
                return;
            }
            if (accepted) {
                this.cancelTimers();
                this.raise();
            }
            else {
                this.drop('identity-refused', REPLICA_LINK_CLOSE.refused);
            }
        });
    }

    /** Signs the peer's challenge, once per connection. */
    private answerChallenge(nonce: string): void {
        if (this.proved) {
            this.drop('protocol-error', REPLICA_LINK_CLOSE.refused);
            return;
        }
        this.proved = true;
        const { certificate, signature } = this.dependencies.prove({
            protocolVersion: REPLICA_LINK_PROTOCOL_VERSION,
            dialerStreamId: this.config.ownStreamId,
            acceptorStreamId: this.config.peerStreamId,
            nonce
        });
        this.sendFrame({ kind: 'certificate', certificate });
        this.sendFrame({ kind: 'proof', signature });
    }

    private raise(): void {
        const { timers } = this.dependencies;
        const { timing } = this.config;
        this.phase = 'up';
        this.hasBeenUp = true;
        this.heartbeat = new ReplicaLinkHeartbeat({
            timers,
            timing,
            sendPing: (sentAtMs) => this.sendFrame({ kind: 'ping', sentAtMs }),
            firstPing: this.dials ? 'now' : 'after-interval',
            pingAfterBytes: REPLICA_LINK_PING_AFTER_BYTES,
            onSilent: () => this.drop('heartbeat-timeout', REPLICA_LINK_CLOSE.silent)
        });
        this.peerTakesMessages = this.dials;
        this.heartbeat.start();
        this.cancelConnectionTimers.push(
            timers.schedule(() => this.reconnectBackoff.recordSuccess(), timing.stableAfterMs)
        );
        this.setState({
            peerStreamId: this.config.peerStreamId,
            status: 'up',
            sinceMs: timers.nowMs(),
            roundTripMs: undefined
        });
    }

    /** Ends the current connection as down for `reason`; the dialing end then waits and dials again. */
    private drop(reason: ReplicaLinkDownReason, closeCode: number | undefined): void {
        this.release(closeCode);
        this.setState(this.toDownState(reason));
        if (this.dials && !this.stopped) {
            const nowMs = this.dependencies.timers.nowMs();
            const backoffMs = this.reconnectBackoff.recordFailure(nowMs) - nowMs;
            const longestMs = this.hasBeenUp ? backoffMs : Math.min(backoffMs, this.config.timing.neverUpMaxWaitMs);
            const waitMs = longestMs * (0.5 + this.dependencies.random() / 2);
            this.cancelRedial = this.dependencies.timers.schedule(() => this.dial(), waitMs);
        }
    }

    /** Lets go of the current connection, closing it when a code is given; its later events are ignored. */
    private release(closeCode: number | undefined): void {
        this.connection += 1;
        this.cancelTimers();
        this.heartbeat?.stop();
        this.heartbeat = undefined;
        if (closeCode !== undefined) {
            this.socket?.close(closeCode, '');
        }
        this.socket = undefined;
        this.phase = 'idle';
        this.peerTakesMessages = false;
        this.proved = false;
    }

    private cancelTimers(): void {
        for (const cancel of this.cancelConnectionTimers.splice(0)) {
            cancel();
        }
    }

    private toCloseReason(code: number): ReplicaLinkDownReason {
        if (this.phase === 'connecting') {
            return 'connect-failed';
        }
        return code === REPLICA_LINK_CLOSE.refused ? 'refused-by-peer' : 'closed-by-peer';
    }

    private toHello(): ReplicaLinkControlFrame {
        return {
            kind: 'hello',
            protocolVersion: REPLICA_LINK_PROTOCOL_VERSION,
            streamId: this.config.ownStreamId,
            peerStreamId: this.config.peerStreamId
        };
    }

    private toDownState(reason: ReplicaLinkDownReason): ReplicaLinkState {
        return {
            peerStreamId: this.config.peerStreamId,
            status: 'down',
            sinceMs: this.dependencies.timers.nowMs(),
            reason
        };
    }

    private sendFrame(frame: ReplicaLinkControlFrame): void {
        this.socket?.send(encodeReplicaLinkFrame(frame));
    }

    private setState(next: ReplicaLinkState): void {
        if (!isSameReplicaLinkCondition(this.state, next)) {
            this.state = next;
            this.dependencies.onStateChanged(next);
        }
    }
}
