import type { FailureBackoff } from '@shared/resilience/failure-backoff.ts';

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
 * A link that is lost before it has been up this long counts as one more failed attempt. It equals the longest
 * wait, so a link that comes up and drops at once (a peer that refuses after the handshake, two processes
 * replacing each other's connections) is dialed at most every 1 to 2 s, not every 50 to 100 ms.
 */
export const REPLICA_LINK_STABLE_AFTER_MS = 2_000;
