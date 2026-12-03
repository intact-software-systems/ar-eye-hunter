import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { browserCredentialStore } from '../../auth/browser-credential-store.ts';
import { guestRoomProofKey } from '../entry/guest-room-requests.ts';

/** Persist both the scoped creator identity and the seat before exposing its invitation to participants. */
export async function rememberGuestEventCreator(lobby: GroupRef, guestSecret: string, access: RoomGuestAccess): Promise<void> {
    const key = guestRoomProofKey(lobby);
    const proof = await browserCredentialStore.readOrCreate(key, guestSecret);
    if (proof !== guestSecret) throw new Error('Another guest identity already occupies this browser for the event.');
    await saveEventGuestAccess(key, access);
}

export function saveEventGuestAccess(proofKey: string, access: RoomGuestAccess): Promise<void> {
    return browserCredentialStore.write(proofKey + '.event-access', JSON.stringify(access));
}
