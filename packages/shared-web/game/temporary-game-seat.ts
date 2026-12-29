import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readGroupSpectatorCapacity } from '@shared/api/group-spectating.ts';
import type { GroupRef, GroupScope } from '@shared/api/group-types.ts';
import { hashRoomInvitationSecret, isGuestInvitationVerifier } from '@shared/api/room-guests/invitation.ts';

import { browserCredentialStore } from '../browser/auth/browser-credential-store.ts';
import { rallar } from '../browser/rallar.ts';
import { guestRoomProofKey } from '../browser/rooms/entry/guest-room-requests.ts';
import { TemporaryRoomCreation } from '../browser/rooms/entry/temporary-room-creation.ts';
import { saveEventGuestAccess } from '../browser/rooms/events/guest-event-access.ts';
import { GuestEventTransfer } from '../browser/rooms/events/guest-event-transfer.ts';

export interface TemporaryGameSeat {
    readonly roomRef: GroupRef;
    readonly sessionId: string;
    readonly invitationSecret: string | undefined;
    readonly watchSecret?: string;
}

export type TemporaryGameEntry =
    | { readonly kind: 'host'; readonly capacity: number; }
    | { readonly kind: 'return'; readonly roomRef: GroupRef; }
    | { readonly kind: 'join' | 'watch'; readonly roomRef: GroupRef; readonly secret: string; };

interface HostedGame {
    readonly roomRef: GroupRef;
    readonly creation: TemporaryRoomCreation;
}

export async function enterTemporaryGame(
    scope: GroupScope,
    entry: TemporaryGameEntry,
    signal: AbortSignal
): Promise<TemporaryGameSeat> {
    await rallar.setup({
        ...scope,
        apiBaseUrl: location.origin,
        start: { connect: false, restoreSession: false, signal }
    });
    signal.throwIfAborted();
    const { roomRef, creation } = entry.kind === 'host'
        ? await hostTemporaryGame(scope, entry, signal)
        : { roomRef: entry.roomRef, creation: undefined };
    const guest = new GuestEventTransfer(roomRef);
    const access = 'secret' in entry
        ? await guest.join(entry.secret, signal, entry.kind === 'watch' ? 'spectator' : 'player')
        : await guest.savedAccess();
    signal.throwIfAborted();
    if (!access) {
        throw new Error('No saved seat in this browser.');
    }
    await rallar.auth.activateGuest({ room: roomRef, access, username: 'Game guest' });
    signal.throwIfAborted();
    const started = await rallar.start({ connect: true, refreshRooms: false, signal });
    signal.throwIfAborted();
    if (started.session?.sessionId !== access.sessionId || !started.connected) {
        throw new Error('The guest session could not connect.');
    }
    const { group, members } = await rallar.rooms.join(roomRef, {
        presenceOnly: true,
        preserveCurrentMembership: true,
        signal
    });
    signal.throwIfAborted();
    const role = members.find((member) => member.principalId === access.clientId && member.status === 'active')?.role;
    if (
        !role || !group.temporaryPlayerRoom || group.eventRoom || !isSameGroupRef(roomRef, group) ||
        role === 'spectator' && readGroupSpectatorCapacity(group.metadata) === 0 ||
        entry.kind === 'watch' && role !== 'spectator' || entry.kind === 'join' && role === 'spectator'
    ) {
        throw new Error('The room or seat is unavailable.');
    }
    const secret = role === 'owner'
        ? await browserCredentialStore.read(guestRoomProofKey(roomRef) + '.game-link')
        : null;
    signal.throwIfAborted();
    await creation?.clear();
    return {
        roomRef,
        sessionId: access.sessionId,
        invitationSecret: isGuestInvitationVerifier(secret) ? secret : undefined,
        watchSecret: isGuestInvitationVerifier(secret) && readGroupSpectatorCapacity(group.metadata) === 1
            ? await hashRoomInvitationSecret(secret)
            : undefined
    };
}

async function hostTemporaryGame(
    scope: GroupScope,
    entry: Extract<TemporaryGameEntry, { kind: 'host'; }>,
    signal: AbortSignal
): Promise<HostedGame> {
    const creation = new TemporaryRoomCreation(scope);
    const { room, access, invitationSecret } = await creation.start({
        capacity: entry.capacity
    }, signal);
    const key = guestRoomProofKey(room);
    await saveEventGuestAccess(key, access);
    await browserCredentialStore.write(key + '.game-link', invitationSecret);

    return { roomRef: room, creation };
}
