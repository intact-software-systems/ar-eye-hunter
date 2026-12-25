import type { FailureBackoff } from '@shared/resilience/failure-backoff.ts';

import type { ReplicaLinkTiming } from './replica-link-state.ts';

/**
 * How long a peer may be silent before its link counts as down (D1263: 1,000 ms for now). The transport reports
 * nothing while a peer is frozen: at 200 frames a second every send to a peer stopped for 5 s was reported as
 * written (1,000 of 1,000, measured on loopback), so this timeout is the whole time a frozen peer goes unnoticed.
 * It must stay above the longest pause of a healthy process, or a busy peer is taken for a dead one. Measured
 * locally: two idle link processes beside 8 busy loops on 4 cores were never more than 36 ms late in their event
 * loop over 10 minutes, and no link went down for silence at 500, 1,000 or 2,000 ms. An API process's own long
 * turns and a real network are not in that figure.
 */
export const REPLICA_LINK_HEARTBEAT_TIMEOUT_MS = 1_000;

/** Four pings per timeout: a link survives three late or lost in a row. */
export const REPLICA_LINK_HEARTBEAT_INTERVAL_MS = 250;

/**
 * The dialing end's wait before each new dial. A refused connect costs under 1 ms, so the base only keeps a peer
 * that is restarting from being dialed in a tight loop; the bound is the longest a link stays down after its peer
 * listens again, beside the 3 to 4 s an API process takes to start.
 */
export const REPLICA_LINK_RECONNECT_BACKOFF: FailureBackoff.Config = { baseMs: 100, maxMs: 2_000 };

/**
 * The cap on that wait while a link has never been up. A new process is refused by each peer it dials until that
 * peer's next read of the lease rows, at most 1 s and the time of the read later, so with this cap it is dialed in
 * again at most 500 ms after it can be admitted: within 1,500 ms of its registration plus four database answers
 * and the handshake, against the 2,000 ms the cluster proof holds. A process that died before it was linked is
 * dialed every 250 to 500 ms until its lease expires.
 */
const REPLICA_LINK_NEVER_UP_MAX_WAIT_MS = 500;

/**
 * A link that is lost before it has been up this long counts as one more failed attempt. It equals the longest
 * wait, so a link that comes up and drops at once (a peer that refuses after the handshake, two processes
 * replacing each other's connections) is dialed at most every 1 to 2 s, not every 50 to 100 ms.
 */
const REPLICA_LINK_STABLE_AFTER_MS = 2_000;

export const REPLICA_LINK_DEFAULT_TIMING: ReplicaLinkTiming = {
    heartbeatIntervalMs: REPLICA_LINK_HEARTBEAT_INTERVAL_MS,
    heartbeatTimeoutMs: REPLICA_LINK_HEARTBEAT_TIMEOUT_MS,
    reconnectBackoff: REPLICA_LINK_RECONNECT_BACKOFF,
    neverUpMaxWaitMs: REPLICA_LINK_NEVER_UP_MAX_WAIT_MS,
    stableAfterMs: REPLICA_LINK_STABLE_AFTER_MS
};
