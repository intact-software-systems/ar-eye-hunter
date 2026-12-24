import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';

import {
    decodeReplicaLinkFrame,
    encodeReplicaLinkFrame,
    REPLICA_LINK_CLOSE,
    REPLICA_LINK_PROTOCOL_VERSION,
    type ReplicaLinkFrame
} from './replica-link-frame.ts';
import type {
    ReplicaLinkDialInput,
    ReplicaLinkSocket,
    ReplicaLinkSocketEvents,
    ReplicaLinkTlsMaterial
} from './replica-link-socket-port.ts';
import type { ReplicaLinkDownReason, ReplicaLinkState, ReplicaLinkTiming } from './replica-link-state.ts';
import { resolveReplicaLinkDialer } from './resolve-replica-link-dialer.ts';

export namespace ReplicaLink {
    export interface Config {
        readonly ownStreamId: string;
        readonly peerStreamId: string;
        readonly peerAddress: string;
        readonly tls: ReplicaLinkTlsMaterial | undefined;
        readonly timing: ReplicaLinkTiming;
    }

    export interface Dependencies {
        readonly dial: (input: ReplicaLinkDialInput) => ReplicaLinkSocket;
        readonly timers: Timers;
        /** A number in [0, 1) that spreads the waits of ends that lost their links at the same moment. */
        readonly random: () => number;
        readonly verifyPeer: (peerStreamId: string) => Promise<boolean>;
        /** Called once per change of status or of the reason a link is down. */
        readonly onStateChanged: (state: ReplicaLinkState) => void;
    }
}

type ReplicaLinkPhase = 'idle' | 'connecting' | 'handshaking' | 'up';

/**
 * This process's end of its one link to one peer. The end that dials (see `resolveReplicaLinkDialer`) opens the
 * connection and opens it again after a loss; the other end only takes the connection the service admitted. The
 * transport says nothing when a peer freezes, so silence for the heartbeat timeout is the only sign the link is down.
 */
export class ReplicaLink {
    private readonly config: ReplicaLink.Config;
    private readonly dependencies: ReplicaLink.Dependencies;
    private readonly dials: boolean;
    private readonly reconnectBackoff: FailureBackoff;
    private state: ReplicaLinkState;
    private phase: ReplicaLinkPhase = 'idle';
    private socket: ReplicaLinkSocket | undefined;
    /** Counts this end's connections; an event of an earlier connection is ignored. */
    private connection = 0;
    private lastHeardAtMs = 0;
    private roundTripMs: number | undefined;
    private cancelSilenceCheck: (() => void) | undefined;
    private stopPings: (() => void) | undefined;
    private cancelRedial: (() => void) | undefined;
    private stopped = false;

    constructor(config: ReplicaLink.Config, dependencies: ReplicaLink.Dependencies) {
        this.config = config;
        this.dependencies = dependencies;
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

    /** Takes a connection whose hello the service admitted, in place of any earlier one, and answers the hello. */
    acceptSocket(socket: ReplicaLinkSocket): ReplicaLinkSocketEvents {
        this.release(REPLICA_LINK_CLOSE.superseded);
        const connection = this.connection;
        this.socket = socket;
        this.lastHeardAtMs = this.dependencies.timers.nowMs();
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
        this.lastHeardAtMs = this.dependencies.timers.nowMs();
        this.scheduleSilenceCheck(connection, this.config.timing.heartbeatTimeoutMs);
        this.socket = this.dependencies.dial({
            address: this.config.peerAddress,
            tls: this.config.tls,
            onOpen: () => this.sendHelloOnOpen(connection),
            events: this.toSocketEvents(connection)
        });
    }

    private sendHelloOnOpen(connection: number): void {
        if (connection === this.connection && this.phase === 'connecting') {
            this.phase = 'handshaking';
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
        const frame = decodeReplicaLinkFrame(text);
        this.lastHeardAtMs = this.dependencies.timers.nowMs();
        if (this.phase === 'handshaking') {
            void this.completeDial(connection, frame);
        }
        else if (frame === undefined || frame.kind === 'hello') {
            this.drop('protocol-error', REPLICA_LINK_CLOSE.refused);
        }
        else if (frame.kind === 'ping') {
            this.sendFrame({ kind: 'pong', sentAtMs: frame.sentAtMs });
        }
        else {
            this.roundTripMs = this.lastHeardAtMs - frame.sentAtMs;
        }
    }

    /** The dialing end's half of the handshake: the answer names this pair, and the verifier accepts the peer. */
    private async completeDial(connection: number, frame: ReplicaLinkFrame | undefined): Promise<void> {
        const answersThisPair = frame?.kind === 'hello' &&
            frame.protocolVersion === REPLICA_LINK_PROTOCOL_VERSION &&
            frame.streamId === this.config.peerStreamId &&
            frame.peerStreamId === this.config.ownStreamId;
        const accepted = answersThisPair && await this.dependencies.verifyPeer(this.config.peerStreamId);
        if (connection !== this.connection) {
            return;
        }
        if (accepted) {
            this.raise(connection);
        }
        else {
            this.drop('identity-refused', REPLICA_LINK_CLOSE.refused);
        }
    }

    private raise(connection: number): void {
        this.phase = 'up';
        this.roundTripMs = undefined;
        this.reconnectBackoff.recordSuccess();
        this.cancelSilenceCheck?.();
        this.scheduleSilenceCheck(connection, this.config.timing.heartbeatTimeoutMs);
        this.stopPings = startRepeating({
            timers: this.dependencies.timers,
            intervalMs: this.config.timing.heartbeatIntervalMs,
            firstRun: 'after-interval',
            run: () => this.sendFrame({ kind: 'ping', sentAtMs: this.dependencies.timers.nowMs() })
        });
        this.setState({
            peerStreamId: this.config.peerStreamId,
            status: 'up',
            sinceMs: this.dependencies.timers.nowMs(),
            roundTripMs: undefined
        });
    }

    /** One pending check per connection: it ends the connection once the peer has been silent for the timeout. */
    private scheduleSilenceCheck(connection: number, delayMs: number): void {
        this.cancelSilenceCheck = this.dependencies.timers.schedule(() => {
            if (connection !== this.connection) {
                return;
            }
            const remainingMs = this.lastHeardAtMs + this.config.timing.heartbeatTimeoutMs -
                this.dependencies.timers.nowMs();
            if (remainingMs > 0) {
                this.scheduleSilenceCheck(connection, remainingMs);
            }
            else {
                this.drop(this.phase === 'up' ? 'heartbeat-timeout' : 'handshake-timeout', REPLICA_LINK_CLOSE.silent);
            }
        }, delayMs);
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
        this.cancelSilenceCheck?.();
        this.cancelSilenceCheck = undefined;
        this.stopPings?.();
        this.stopPings = undefined;
        if (closeCode !== undefined) {
            this.socket?.close(closeCode, '');
        }
        this.socket = undefined;
        this.phase = 'idle';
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
