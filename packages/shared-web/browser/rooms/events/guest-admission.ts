import type { GroupRef } from '@shared/api/group-types.ts';
import { isGuestInvitationVerifier } from '@shared/api/room-guests/invitation.ts';

import { browserCredentialStore } from '../../auth/browser-credential-store.ts';
import { GuestRoomRequests } from '../entry/guest-room-requests.ts';
import { redeemRoomGuestInvitation } from '../entry/redeem-guest-invitation.ts';
import { saveEventGuestAccess } from './guest-event-access.ts';
import { GuestEventTransfer } from './guest-event-transfer.ts';

export interface LobbyGuest {
    readonly lobby: GroupRef;
    readonly displayName: string;
}

export async function startGuestAdmission(visit: LobbyGuest, slot: string) {
    const guest = new GuestRoomRequests(visit.lobby, 'room');
    await guest.proof();
    const { requestId } = await guest.decide(slot, 'join', '', visit.displayName);
    return requestId;
}

interface InvitedGuest extends LobbyGuest {
    readonly invitationSecret: string;
}

export async function readGuestAdmission(visit: InvitedGuest, requestId: string, signal: AbortSignal) {
    const saved = await new GuestEventTransfer(visit.lobby).savedAccess();
    return saved ?? redeemGuestAdmission(visit, requestId, signal);
}

export async function redeemGuestAdmission(visit: InvitedGuest, requestId: string, signal: AbortSignal) {
    const { lobby, displayName, invitationSecret } = visit;
    const guest = new GuestRoomRequests(lobby, 'room');
    const guestSecret = await browserCredentialStore.read(guest.key);
    if (!isGuestInvitationVerifier(guestSecret)) {
        return;
    }
    signal.throwIfAborted();
    const access = await redeemRoomGuestInvitation(lobby, { guestSecret, displayName, invitationSecret }, {
        requestId,
        signal
    });
    await saveEventGuestAccess(guest.key, access);
    return access;
}
