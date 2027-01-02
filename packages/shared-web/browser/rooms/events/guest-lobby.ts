import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';

import { rallar } from '../../rallar.ts';
import { GuestLobbyConnection } from '../connection/guest-lobby-connection.ts';
import type { LobbyGuest } from './guest-admission.ts';
import { RallarRoomEvent } from './rallar-room-event.ts';

export async function joinGuestLobby(visit: LobbyGuest, access: RoomGuestAccess, signal: AbortSignal) {
    const { lobby, displayName } = visit;
    signal.throwIfAborted();
    await rallar.auth.activateGuest({ room: lobby, access, username: displayName });
    signal.throwIfAborted();
    await rallar.connect({ signal });
    signal.throwIfAborted();
    const { members } = await rallar.rooms.join(lobby, {
        signal,
        presenceOnly: true,
        preserveCurrentMembership: true
    });
    signal.throwIfAborted();
    return members.find((member) => member.principalId === access.clientId)?.guestLease?.displayName ?? displayName;
}

export async function startGuestEvent(lobby: GroupRef, signal: AbortSignal) {
    signal.throwIfAborted();
    const event = new RallarRoomEvent(rallar, lobby);
    // Losing lobby access can close the socket before it delivers the event revision.
    const unsubscribe = rallar.ws.onLifecycle((change) => {
        if (change.kind === 'close' && !change.intentional && change.code === 1008) {
            void event.refresh();
        }
    }, { emitCurrent: false });
    signal.addEventListener('abort', () => {
        unsubscribe();
        event.stop();
    }, { once: true });
    // The first read can take seconds, and the page's tab can be hidden before and during it.
    const connection = new GuestLobbyConnection({ browser: rallar, lobby, event, signal });
    connection.returnIfLost();
    await event.start();
    signal.throwIfAborted();
    return { event, connection };
}
