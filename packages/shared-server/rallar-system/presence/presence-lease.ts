/**
 * Client and group presence sessions share one lease-bounding policy.
 *
 * Session timestamps are client-supplied, and the disconnect path no-ops when a
 * disconnect predates the stored heartbeat. A far-future `connectedAtEpochMs` or
 * `lastHeartbeatAtEpochMs` would therefore make a session permanently
 * undisconnectable — a real-time disconnect (including WS-close cleanup) would
 * always be treated as stale — pinning the session online and holding both a
 * member-session slot and a topology seat. Reject connect/heartbeat timestamps
 * beyond a small clock-skew tolerance so a heartbeat cannot be dated in the
 * future.
 */
export const MAX_PRESENCE_TIMESTAMP_SKEW_MS = 5 * 60 * 1_000;

/** The longest a group presence session stays present without a renewal, and the lease of a connect that names none. */
export const MAX_GROUP_PRESENCE_LEASE_MS = 24 * 60 * 60 * 1_000;

/** A later expiry is shortened, not refused: a client that asks for the full lease on a clock ahead stays admitted. */
export function computeGroupPresenceExpiresAtEpochMs(requestedEpochMs: number, attemptAtEpochMs: number): number {
    return Math.min(requestedEpochMs, attemptAtEpochMs + MAX_GROUP_PRESENCE_LEASE_MS);
}

export function isPresenceTimestampWithinSkew(valueEpochMs: number, nowEpochMs: number): boolean {
    return valueEpochMs <= nowEpochMs + MAX_PRESENCE_TIMESTAMP_SKEW_MS;
}
