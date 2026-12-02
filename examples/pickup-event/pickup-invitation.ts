import type { GroupRef } from '@shared/api/group-types.ts';
import type { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { isGuestInvitationVerifier, type RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { decodeStateScope, type StateScope } from '@shared/api/state-types.ts';
import { readCourtAlertLaunch } from '@shared-web/browser/rooms/events/court-alert-notification.ts';
import { rallar } from '@shared-web/browser/rallar.ts';

export interface PickupInvitation {
    readonly lobby: GroupRef;
    readonly invitationSecret: string | null;
}

export function pickupInvitationLink(lobby: GroupRef, invitationSecret: string): URL {
    const link = new URL(location.pathname, location.origin);
    link.searchParams.set('event', lobby.groupId);
    link.hash = new URLSearchParams({ invite: invitationSecret }).toString();
    return link;
}

export async function openPickupInvitation(signal: AbortSignal): Promise<PickupInvitation | { scope: StateScope }> {
    const response = await fetch('./event.json', { cache: 'no-store', signal });
    if (!response.ok) throw new Error('This event invitation is unavailable.');
    const settings = await response.json();
    rallar.configure({ apiBaseUrl: settings.apiBaseUrl ?? location.origin });
    if ('scope' in settings) {
        const scope = decodeStateScope(settings.scope);
        rallar.setDefaults(scope);
        const url = new URL(location.href);
        const alert = readCourtAlertLaunch(url);
        const groupId = url.searchParams.get('event') ??
            (alert?.lobby.applicationId === scope.applicationId && alert.lobby.workspaceId === scope.workspaceId ? alert.lobby.groupId : null);
        if (!groupId) return { scope };
        const invitationSecret = new URLSearchParams(url.hash.slice(1)).get('invite');
        if (invitationSecret !== null && !isGuestInvitationVerifier(invitationSecret)) throw new TypeError('Invalid event invitation.');
        return { lobby: decodeExactGroupRef({ ...scope, groupId }, 'Invited event'), invitationSecret };
    }
    if (!isGuestInvitationVerifier(settings.invitationSecret)) throw new TypeError('Invalid event invitation.');
    const lobby = decodeExactGroupRef(settings.lobby, 'Invited event');
    rallar.setDefaults({ applicationId: lobby.applicationId, workspaceId: lobby.workspaceId });
    return { lobby, invitationSecret: settings.invitationSecret };
}

interface PickupJoin extends PickupInvitation {
    readonly transfer: GuestEventTransfer;
    readonly signal: AbortSignal;
}

export async function joinPickupLobby({ lobby, transfer, invitationSecret, signal }: PickupJoin): Promise<RoomGuestAccess> {
    const access = invitationSecret ? await transfer.join(invitationSecret, signal) : await transfer.savedAccess();
    if (!access) throw new Error('Open the participant invitation in this browser first.');
    await rallar.auth.activateGuest({room:lobby, access, username:'Pickup player'});
    await rallar.connect({signal});
    await rallar.rooms.join(lobby, {presenceOnly:true, signal, preserveCurrentMembership:true});
    return access;
}
