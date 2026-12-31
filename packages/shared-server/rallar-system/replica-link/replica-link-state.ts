import type { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import { REPLICA_LINK_CLOSE } from './replica-link-frame.ts';

export type ReplicaLinkDownReason =
    /** No connection has been up yet: this end is dialing, or waiting to be dialed. */
    | 'not-connected'
    /** The dial ended, or the heartbeat timeout passed, before the connection opened. */
    | 'connect-failed'
    /** The connection opened and the handshake, the verifier's answer included, did not end within the heartbeat timeout. */
    | 'handshake-timeout'
    /** This end refused the peer: its hello, its place in the pair, or the verifier's answer or failure. */
    | 'identity-refused'
    /** The peer refused this end. */
    | 'refused-by-peer'
    /** The link was up and nothing arrived from the peer for the heartbeat timeout. */
    | 'heartbeat-timeout'
    /** The peer sent a frame over the size bound, one that is not of the protocol, or a hello or a second challenge out of turn. */
    | 'protocol-error'
    /** The link was up and the peer opened a new connection, which took its place. */
    | 'superseded'
    /** The peer closed the connection, or the connection was lost. */
    | 'closed-by-peer'
    /** This end stopped. */
    | 'stopped';

/**
 * One link as its owner sees it. `sinceMs` is on the clock of the timers the service was given, which must be
 * elapsed timers: a wall clock that steps would misdate states and misjudge silence.
 */
export type ReplicaLinkState =
    | {
        readonly peerStreamId: string;
        readonly status: 'up';
        readonly sinceMs: number;
        /** The last heartbeat's round trip; undefined until the first one returns. */
        readonly roundTripMs: number | undefined;
    }
    | {
        readonly peerStreamId: string;
        readonly status: 'down';
        readonly sinceMs: number;
        readonly reason: ReplicaLinkDownReason;
    };

export interface ReplicaLinkTiming {
    /** How often each end pings the other while the link is up. */
    readonly heartbeatIntervalMs: number;
    /** The silence after which an end takes the link for down; also the bound on a connect and its handshake. */
    readonly heartbeatTimeoutMs: number;
    /** The dialing end's wait before each new dial, of which it takes between half and all, at random. */
    readonly reconnectBackoff: FailureBackoff.Config;
    /** The most that wait grows to while the link has never been up. */
    readonly neverUpMaxWaitMs: number;
    /** How long a link must stay up before the wait starts over; a link that is lost sooner lengthens it. */
    readonly stableAfterMs: number;
}

/** Whether two states of one link agree on its status and, when it is down, on the reason. */
export function isSameReplicaLinkCondition(one: ReplicaLinkState, other: ReplicaLinkState): boolean {
    return one.status === 'up' || other.status === 'up' ? one.status === other.status : one.reason === other.reason;
}

/** Why an open connection is over that its peer, or the transport, closed with the code. */
export function resolveReplicaLinkCloseReason(code: number): ReplicaLinkDownReason {
    return code === REPLICA_LINK_CLOSE.refused ? 'refused-by-peer' : 'closed-by-peer';
}
