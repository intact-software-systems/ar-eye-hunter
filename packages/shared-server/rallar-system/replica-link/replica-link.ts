import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import {
    decodeReplicaLinkFrame,
    encodeReplicaLinkFrame,
    REPLICA_LINK_CLOSE,
    REPLICA_LINK_MAX_FRAME_BYTES,
    REPLICA_LINK_PROTOCOL_VERSION,
    type ReplicaLinkFrame
} from './replica-link-frame.ts';
import type { ReplicaLinkCredential, ReplicaLinkProofSubject } from './replica-link-identity-port.ts';
import type {
    ReplicaLinkDialInput,
    ReplicaLinkPeerClaim,
    ReplicaLinkSocket,
    ReplicaLinkSocketEvents,
    ReplicaLinkTlsMaterial,
    ReplicaLinkTransportIdentity
} from './replica-link-socket-port.ts';
import type { ReplicaLinkDownReason, ReplicaLinkState, ReplicaLinkTiming } from './replica-link-state.ts';
import { resolveReplicaLinkDialer } from './resolve-replica-link-dialer.ts';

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
    private state: ReplicaLinkState;
    private phase: ReplicaLinkPhase = 'idle';
    private socket: ReplicaLinkSocket | undefined;
    /** Counts this end's connections; an event or an answer of an earlier connection is ignored. */
    private connection = 0;
    /** What the transport knew of the peer when the dialed connection opened. */
    private transport: ReplicaLinkTransportIdentity = { remoteAddress: undefined, certificateNames: [] };
    private lastHeardAtMs = 0;
    private roundTripMs: number | undefined;
    /** When this end sent the pings of the current connection that no pong has answered, oldest first. */
    private unansweredPingsSentAtMs: number[] = [];
    /** Whether this end has signed the challenge of the current connection; it signs one. */
    private proved = false;
    /** The timers of the current connection: the handshake's deadline or the silence check, the pings, the stable mark. */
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
        return this.state.status === 'up' ? { ...this.state, roundTripMs: this.roundTripMs } : this.state;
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
        this.raise(connection);
        return this.toSocketEvents(connection);
    }

    /** Records that this end refused the peer's connection; a link that is up on another connection stays up. */
    refuse(): void {
        if (this.phase !== 'up' && !this.stopped) {
            this.setState(this.toDownState('identity-refused'));
        }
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
        return {
            onText: (text) => {
                if (connection === this.connection) {
                    this.readFrame(connection, text);
                }
            },
            onClose: (code) => {
                if (connection === this.connection) {
                    this.drop(this.toCloseReason(code), undefined);
                }
            }
        };
    }

    private readFrame(connection: number, text: string): void {
        const frame = text.length > REPLICA_LINK_MAX_FRAME_BYTES ? undefined : decodeReplicaLinkFrame(text);
        if (this.phase === 'awaiting-answer' && frame !== undefined) {
            this.readAnswer(connection, frame);
        }
        else if (frame === undefined || (frame.kind !== 'ping' && frame.kind !== 'pong')) {
            this.drop('protocol-error', REPLICA_LINK_CLOSE.refused);
        }
        else if (frame.kind === 'ping') {
            this.lastHeardAtMs = this.dependencies.timers.nowMs();
            this.sendFrame({ kind: 'pong', sentAtMs: frame.sentAtMs });
        }
        else {
            this.lastHeardAtMs = this.dependencies.timers.nowMs();
            this.readPong(frame.sentAtMs);
        }
    }

    /**
     * The round trip is measured from a ping this end sent to the first pong that returns its time. A pong that
     * names no such ping, or one already answered, says only that the peer is there.
     */
    private readPong(sentAtMs: number): void {
        const answered = this.unansweredPingsSentAtMs.indexOf(sentAtMs);
        if (answered >= 0) {
            this.unansweredPingsSentAtMs.splice(0, answered + 1);
            this.roundTripMs = this.lastHeardAtMs - sentAtMs;
        }
    }

    /** Remembers no ping older than the heartbeat timeout: a pong that late is not measured. */
    private sendPing(): void {
        const nowMs = this.dependencies.timers.nowMs();
        this.unansweredPingsSentAtMs = this.unansweredPingsSentAtMs
            .filter((sentAtMs) => sentAtMs > nowMs - this.config.timing.heartbeatTimeoutMs);
        this.unansweredPingsSentAtMs.push(nowMs);
        this.sendFrame({ kind: 'ping', sentAtMs: nowMs });
    }

    /**
     * The dialing end's half of the handshake. A challenge is answered with this end's certificate and proof, in
     * two frames so that each fits the frame bound, and once: a second challenge on the connection is out of turn,
     * so no peer has this end sign more than one proof per connection. The answer after that must be the hello of
     * this pair before the verifier is asked. While it is asked the accepting end already pings, and those pings
     * are answered; a second hello is out of turn and ends the connection.
     */
    private readAnswer(connection: number, frame: ReplicaLinkFrame): void {
        if (frame.kind === 'challenge' && this.proved) {
            this.drop('protocol-error', REPLICA_LINK_CLOSE.refused);
            return;
        }
        if (frame.kind === 'challenge') {
            this.proved = true;
            const { certificate, signature } = this.dependencies.prove({
                protocolVersion: REPLICA_LINK_PROTOCOL_VERSION,
                dialerStreamId: this.config.ownStreamId,
                acceptorStreamId: this.config.peerStreamId,
                nonce: frame.nonce
            });
            this.sendFrame({ kind: 'certificate', certificate });
            this.sendFrame({ kind: 'proof', signature });
            return;
        }
        const answersThisPair = frame.kind === 'hello' &&
            frame.protocolVersion === REPLICA_LINK_PROTOCOL_VERSION &&
            frame.streamId === this.config.peerStreamId &&
            frame.peerStreamId === this.config.ownStreamId;
        if (!answersThisPair) {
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
                this.raise(connection);
            }
            else {
                this.drop('identity-refused', REPLICA_LINK_CLOSE.refused);
            }
        });
    }

    private raise(connection: number): void {
        const { timers } = this.dependencies;
        const { timing } = this.config;
        this.phase = 'up';
        this.roundTripMs = undefined;
        this.unansweredPingsSentAtMs = [];
        this.lastHeardAtMs = timers.nowMs();
        this.scheduleSilenceCheck(connection, timing.heartbeatTimeoutMs);
        this.cancelConnectionTimers.push(
            startRepeating({
                timers,
                intervalMs: timing.heartbeatIntervalMs,
                firstRun: 'after-interval',
                run: () => this.sendPing()
            }),
            timers.schedule(() => this.reconnectBackoff.recordSuccess(), timing.stableAfterMs)
        );
        this.setState({
            peerStreamId: this.config.peerStreamId,
            status: 'up',
            sinceMs: timers.nowMs(),
            roundTripMs: undefined
        });
    }

    /** One pending check per connection: it ends the connection once the peer has been silent for the timeout. */
    private scheduleSilenceCheck(connection: number, delayMs: number): void {
        this.cancelConnectionTimers.push(this.dependencies.timers.schedule(() => {
            if (connection !== this.connection) {
                return;
            }
            const remainingMs = this.lastHeardAtMs + this.config.timing.heartbeatTimeoutMs -
                this.dependencies.timers.nowMs();
            if (remainingMs > 0) {
                this.scheduleSilenceCheck(connection, remainingMs);
            }
            else {
                this.drop('heartbeat-timeout', REPLICA_LINK_CLOSE.silent);
            }
        }, delayMs));
    }

    /** Ends the current connection as down for `reason`; the dialing end then waits and dials again. */
    private drop(reason: ReplicaLinkDownReason, closeCode: number | undefined): void {
        this.release(closeCode);
        this.setState(this.toDownState(reason));
        if (this.dials && !this.stopped) {
            const nowMs = this.dependencies.timers.nowMs();
            const waitMs = (this.reconnectBackoff.recordFailure(nowMs) - nowMs) *
                (0.5 + this.dependencies.random() / 2);
            this.cancelRedial = this.dependencies.timers.schedule(() => this.dial(), waitMs);
        }
    }

    /** Lets go of the current connection, closing it when a code is given; its later events are ignored. */
    private release(closeCode: number | undefined): void {
        this.connection += 1;
        this.cancelTimers();
        if (closeCode !== undefined) {
            this.socket?.close(closeCode, '');
        }
        this.socket = undefined;
        this.phase = 'idle';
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

    private toHello(): ReplicaLinkFrame {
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

    private sendFrame(frame: ReplicaLinkFrame): void {
        this.socket?.send(encodeReplicaLinkFrame(frame));
    }

    private setState(next: ReplicaLinkState): void {
        const previous = this.state;
        const unchanged = previous.status === next.status &&
            (previous.status === 'up' || (next.status === 'down' && previous.reason === next.reason));
        if (!unchanged) {
            this.state = next;
            this.dependencies.onStateChanged(next);
        }
    }
}
