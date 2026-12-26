import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { TemporaryRoomCreation } from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import { saveEventGuestAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isGuestInvitationVerifier } from '@shared/api/room-guests/invitation.ts';

import { toPartyLink, type GameNightInvitation } from '../../read-invitation.ts';
import { scope } from '../../table-participants.ts';
import { writePartyVisit } from '../game-night-visits.ts';

export interface PartyRoom {
    readonly roomRef: GroupRef;
    readonly title: string;
    readonly principalId: string;
    readonly link: string | null;
}

export async function createParty(title: string, signal: AbortSignal): Promise<GroupRef> {
    const creation = new TemporaryRoomCreation(scope);
    const { room, access, invitationSecret } = await creation.start({ displayName: title }, signal);
    const key = guestRoomProofKey(room);
    await saveEventGuestAccess(key, access);
    await browserCredentialStore.write(key + '.party-invitation', invitationSecret);
    await writePartyVisit(room.groupId);
    await creation.clear();
    return room;
}

export async function openParty(
    roomRef: GroupRef,
    invitation: GameNightInvitation | null,
    signal: AbortSignal
): Promise<PartyRoom> {
    const guest = new GuestEventTransfer(roomRef);
    const access = invitation ? await guest.join(invitation.invitationSecret, signal) : await guest.savedAccess();
    if (!access) {
        throw new Error('Return using a private party link or Find nearby.');
    }
    signal.throwIfAborted();
    await rallar.auth.activateGuest({ room: roomRef, access, username: 'Party guest' });
    signal.throwIfAborted();
    await rallar.connect({ signal });
    signal.throwIfAborted();
    const { group } = await rallar.rooms.join(roomRef, { presenceOnly: true, preserveCurrentMembership: true, signal });
    signal.throwIfAborted();
    if (!group.temporaryPlayerRoom || group.eventRoom) {
        throw new Error('This room is not a party.');
    }
    const secret = await browserCredentialStore.read(guestRoomProofKey(roomRef) + '.party-invitation');
    const link = isGuestInvitationVerifier(secret) ? toPartyLink({ lobby: roomRef, invitationSecret: secret }) : null;
    await writePartyVisit(roomRef.groupId);
    return { roomRef, title: group.displayName, principalId: access.clientId, link };
}
