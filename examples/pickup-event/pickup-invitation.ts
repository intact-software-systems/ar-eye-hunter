import type { GroupRef } from '@shared/api/group-types.ts';
import type { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import type { RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { rallar } from '@shared-web/browser/rallar.ts';

export async function openPickupInvitation(signal: AbortSignal) {
    const response = await fetch('./event.json', {cache:'no-store', signal});
    if (!response.ok) throw new Error('This event invitation is unavailable.');
    const settings = await response.json();
    if (typeof settings.invitationSecret !== 'string') throw new TypeError('Invalid event invitation.');
    const lobby = decodeExactGroupRef(settings.lobby, 'Invited event');
    const apiBaseUrl = settings.apiBaseUrl ?? location.origin;
    rallar.configure({ apiBaseUrl });
    rallar.setDefaults({ applicationId: lobby.applicationId, workspaceId: lobby.workspaceId });
    return { lobby, invitationSecret: settings.invitationSecret };
}

interface PickupJoin {
    readonly lobby: GroupRef;
    readonly transfer: GuestEventTransfer;
    readonly invitationSecret: string;
    readonly signal: AbortSignal;
}

export async function joinPickupLobby({ lobby, transfer, invitationSecret, signal }: PickupJoin): Promise<RoomGuestAccess> {
    const access = await transfer.join(invitationSecret, signal);
    await rallar.auth.activateGuest({room:lobby, access, username:'Pickup player'});
    await rallar.connect({signal});
    await rallar.rooms.join(lobby, {presenceOnly:true, signal, preserveCurrentMembership:true});
    return access;
}
