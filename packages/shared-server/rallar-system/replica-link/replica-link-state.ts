import type { FailureBackoff } from '@shared/resilience/failure-backoff.ts';

export type ReplicaLinkDownReason =
    /** No connection has been up yet: this end is dialing, or waiting to be dialed. */
    | 'not-connected'
    /** The dial ended before the connection opened. */
    | 'connect-failed'
    /** The connection opened and the peer's hello did not arrive within the heartbeat timeout. */
    | 'handshake-timeout'
    /** This end refused the peer: its hello, its place in the pair, or the verifier's answer. */
    | 'identity-refused'
    /** The peer refused this end. */
    | 'refused-by-peer'
    /** The link was up and nothing arrived from the peer for the heartbeat timeout. */
    | 'heartbeat-timeout'
    /** The link was up and the peer sent something that is not a frame of the protocol. */
    | 'protocol-error'
    /** The peer closed the connection, or the connection was lost. */
    | 'closed-by-peer'
    /** This end stopped. */
    | 'stopped';

/** One link as its owner sees it; `sinceMs` is on the clock of the timers the service was given. */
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
    /** The dialing end's wait before each new dial; a link that came up starts it over. */
    readonly reconnectBackoff: FailureBackoff.Config;
}
