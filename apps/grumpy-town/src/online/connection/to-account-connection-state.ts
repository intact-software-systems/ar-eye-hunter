import type { RoomConnection } from '@shared-web/browser/rooms/connection/room-connection.ts';

/**
 * What a registered player is told. Without a session there is no town to return to, and the page says why the session
 * ended. A page that was in no town yet can have lost none, so a refusal there is not about a town.
 */
export function toAccountConnectionState(
    state: RoomConnection.State,
    { hasSession, hasTown }: { readonly hasSession: boolean; readonly hasTown: boolean; }
): RoomConnection.State {
    if (!hasSession) {
        return { kind: 'steady' };
    }
    return state.kind === 'lost' && !hasTown ? { kind: 'lost', error: new Error('No connection.') } : state;
}
