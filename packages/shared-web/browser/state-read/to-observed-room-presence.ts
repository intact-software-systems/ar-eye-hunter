import type { GroupSnapshot } from '../rooms/room-group-state-translation.ts';

/**
 * The room as its events tell it. The server announces when a session ends, but not that one was renewed, so a lease end
 * in this browser's snapshot says nothing about another player's session.
 */
export function toObservedRoomPresence(snapshot: GroupSnapshot, nowEpochMs: number): GroupSnapshot {
    return {
        ...snapshot,
        activeSessions: snapshot.activeSessions.map((session) => ({
            ...session,
            expiresAtEpochMs: Math.max(session.expiresAtEpochMs, nowEpochMs + 1)
        }))
    };
}
