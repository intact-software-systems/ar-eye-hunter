import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isRoomGuestAccess, type RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';

import { browserCredentialStore } from '../../auth/browser-credential-store.ts';
import { guestRoomProofKey } from '../entry/guest-room-requests.ts';

/** Persist both the scoped creator identity and the seat before exposing its invitation to participants. */
export async function rememberGuestEventCreator(
    key: string,
    guestSecret: string,
    access: RoomGuestAccess
): Promise<void> {
    const proof = await browserCredentialStore.readOrCreate(key, guestSecret);
    if (proof !== guestSecret) {
        throw new Error('Another guest identity already occupies this browser for the event.');
    }
    await saveEventGuestAccess(key, access);
}

export function saveEventGuestAccess(proofKey: string, access: RoomGuestAccess): Promise<void> {
    return browserCredentialStore.write(proofKey + '.event-access', JSON.stringify(access));
}

export function removeEventGuestAccess(proofKey: string): Promise<void> {
    return browserCredentialStore.remove(proofKey + '.event-access');
}

export async function readGuestEventAccess(proofKey: string): Promise<RoomGuestAccess | null> {
    const saved = await browserCredentialStore.read(proofKey + '.event-access');
    if (!saved) {
        return null;
    }
    const access = JSON.parse(saved);
    if (!isRoomGuestAccess(access)) {
        throw new TypeError('Invalid saved guest event admission.');
    }
    return access;
}

/** Use the endpoint that owns the request, even when another application reconfigures the page. */
export async function readGuestEventSession(room: GroupRef, baseUrl: string): Promise<AuthSession> {
    const access = await readGuestEventAccess(guestRoomProofKey(room, baseUrl));
    if (!access) {
        throw new Error('Return to your room before continuing.');
    }
    return { ...access, guestRoom: room, username: access.clientId };
}
