import type { GroupPresenceSession, SessionId } from '@shared/api/group-types.ts';

/**
 * One stay of each session in the room, as the server tells it from the next under the same session id. A page that was
 * loaded again, or joined the room again after its connection was lost, has a new one; a heartbeat keeps it.
 */
export function toRoomStays(sessions: readonly GroupPresenceSession[]): ReadonlyMap<SessionId, string> {
    return new Map(
        sessions.map(({ sessionId, generationId, generationVersion }) => [
            sessionId,
            `${generationId}/${generationVersion}`
        ])
    );
}
