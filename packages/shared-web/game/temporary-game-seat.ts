import { isSameGroupRef, isSameGroupScope } from '@shared/api/api-type-utils.ts';
import { readGroupSpectatorCapacity } from '@shared/api/group-spectating.ts';
import type {
    Group,
    GroupRef,
    GroupRole,
    GroupScope
} from '@shared/api/group-types.ts';
import type { CourtDestination } from '@shared/api/room-events/court-destination.ts';
import {
    hashRoomInvitationSecret,
    isGuestInvitationVerifier,
    type RoomGuestAccess
} from '@shared/api/room-guests/invitation.ts';

import { browserCredentialStore } from '../browser/auth/browser-credential-store.ts';
import { rallar } from '../browser/rallar.ts';
import { guestRoomProofKey } from '../browser/rooms/entry/guest-room-requests.ts';
import { TemporaryRoomCreation } from '../browser/rooms/entry/temporary-room-creation.ts';
import { readCourtLaunch, redeemCourtLaunch } from '../browser/rooms/events/court-launch.ts';
import { saveEventGuestAccess } from '../browser/rooms/events/guest-event-access.ts';
import { GuestEventTransfer } from '../browser/rooms/events/guest-event-transfer.ts';
import { findStateGroup } from '../browser/state-read/state-snapshot-http-api.ts';

export interface TemporaryGameSeat {
    readonly roomRef: GroupRef;
    readonly sessionId: string;
    readonly invitationSecret: string | undefined;
    readonly watchSecret?: string;
    /** Present on a seat in an event's court. */
    readonly court?: { readonly activity: string; readonly matchId: string; readonly returnUrl: string; };
}

export type TemporaryGameEntry =
    | { readonly kind: 'court'; readonly lobby: GroupRef; readonly code: string; }
    | { readonly kind: 'host'; readonly capacity: number; readonly displayName?: string; }
    | { readonly kind: 'return'; readonly roomRef: GroupRef; }
    | { readonly kind: 'join' | 'watch'; readonly roomRef: GroupRef; readonly secret: string; };

interface GameAdmission {
    readonly roomRef: GroupRef;
    readonly creation?: TemporaryRoomCreation;
    readonly court?: Awaited<ReturnType<typeof redeemCourtLaunch>>;
}

interface ConnectedGameGuest {
    readonly group: Group;
    readonly role: GroupRole;
}

/** A malformed grant must not silently resume a different game. */
export function readTemporaryGameCourt(): Extract<TemporaryGameEntry, { kind: 'court'; }> | null | undefined {
    try {
        const launch = readCourtLaunch();
        return launch ? { ...launch, kind: 'court' } : undefined;
    }
    catch {
        return null;
    }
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

    const admission = await readGameAdmission(scope, entry, signal);
    const { roomRef, creation } = admission;
    const access = admission.court?.access ??
        ('secret' in entry
            ? await joinTemporaryGame(entry, signal)
            : await new GuestEventTransfer(roomRef).savedAccess());
    signal.throwIfAborted();
    if (!access) {
        throw new Error('No saved seat in this browser.');
    }

    const { group, role } = await connectGuest(roomRef, access, signal);
    const destination = group.eventRoom?.destination;
    if (destination || entry.kind === 'court') {
        if (!destination || role === 'spectator') {
            throw new Error('The court is no longer assigned.');
        }
        const court = toAssignedCourt(destination, entry, admission);
        if (admission.court) {
            await saveEventGuestAccess(guestRoomProofKey(roomRef), access);
        }
        return { roomRef, sessionId: access.sessionId, invitationSecret: undefined, court };
    }

    if (
        !group.temporaryPlayerRoom || group.eventRoom ||
        role === 'spectator' && readGroupSpectatorCapacity(group.metadata) === 0 ||
        !matchesRequestedRole(entry, role)
    ) {
        throw new Error('The requested role is unavailable.');
    }

    const secret = role === 'owner'
        ? await browserCredentialStore.read(guestRoomProofKey(roomRef) + '.game-link')
        : null;
    signal.throwIfAborted();
    await creation?.clear();

    const invitationSecret = isGuestInvitationVerifier(secret) ? secret : undefined;
    const watchSecret = invitationSecret && readGroupSpectatorCapacity(group.metadata) === 1
        ? await hashRoomInvitationSecret(invitationSecret)
        : undefined;
    return { roomRef, sessionId: access.sessionId, invitationSecret, watchSecret };
}

/** Takes the seat again after the platform disconnected this page, for example because the phone was locked. */
export async function rejoinTemporaryGame(
    { roomRef, sessionId }: TemporaryGameSeat,
    signal: AbortSignal
): Promise<void> {
    await connectSeat(roomRef, sessionId, signal);
}

async function joinTemporaryGame(
    entry: Extract<TemporaryGameEntry, { kind: 'join' | 'watch'; }>,
    signal: AbortSignal
): Promise<RoomGuestAccess> {
    const { roomRef, kind, secret } = entry;
    const expectedParticipation = kind === 'watch' ? 'spectator' : 'player';
    const access = await new GuestEventTransfer(roomRef).join(secret, signal, expectedParticipation);

    // Both a saved seat and a replayed admission can retain a different role.
    const { members } = await findStateGroup(roomRef.groupId, roomRef, {
        authSession: { ...access, guestRoom: roomRef, username: access.clientId },
        signal
    });
    const member = members.find((candidate) => candidate.principalId === access.clientId);
    if (member?.status !== 'active' || !matchesRequestedRole(entry, member.role)) {
        throw new Error('The requested role is unavailable.');
    }
    return access;
}

async function hostTemporaryGame(
    scope: GroupScope,
    entry: Extract<TemporaryGameEntry, { kind: 'host'; }>,
    signal: AbortSignal
): Promise<GameAdmission> {
    // Named games can share an application with other temporary rooms, including gatherings.
    const suffix = entry.displayName ? JSON.stringify([entry.displayName, entry.capacity]) : '';
    const creation = new TemporaryRoomCreation(scope, {
        readOrCreate: (key, candidate) => browserCredentialStore.readOrCreate(key + suffix, candidate),
        removeIfEqual: (key, saved) => browserCredentialStore.removeIfEqual(key + suffix, saved)
    });
    const { room, access, invitationSecret } = await creation.start({
        displayName: entry.displayName,
        capacity: entry.capacity
    }, signal);
    const key = guestRoomProofKey(room);
    await saveEventGuestAccess(key, access);
    await browserCredentialStore.write(key + '.game-link', invitationSecret);

    return { roomRef: room, creation };
}

async function readGameAdmission(
    scope: GroupScope,
    entry: TemporaryGameEntry,
    signal: AbortSignal
): Promise<GameAdmission> {
    if (entry.kind === 'host') {
        return hostTemporaryGame(scope, entry, signal);
    }
    if (entry.kind !== 'court') {
        return { roomRef: entry.roomRef };
    }
    const court = await redeemCourtLaunch(entry.code, entry.lobby, signal);
    signal.throwIfAborted();
    if (!isSameGroupScope(scope, court.room)) {
        throw new Error('This assignment belongs to another game.');
    }
    verifyReturnUrl(court.returnUrl, entry.lobby);
    return { roomRef: court.room, court };
}

function matchesRequestedRole(entry: TemporaryGameEntry, role: GroupRole): boolean {
    if (entry.kind === 'watch') {
        return role === 'spectator';
    }
    return entry.kind !== 'join' || role !== 'spectator';
}

function toAssignedCourt(
    destination: CourtDestination,
    entry: TemporaryGameEntry,
    admission: GameAdmission
): NonNullable<TemporaryGameSeat['court']> {
    if (!isSameGroupRef(destination.room, admission.roomRef) || entry.kind !== 'return' && entry.kind !== 'court') {
        throw new Error('Return using the assigned seat.');
    }
    if (
        entry.kind === 'court' && (!isSameGroupRef(destination.lobby, entry.lobby) ||
            destination.matchId !== admission.court?.matchId || destination.returnUrl !== admission.court.returnUrl)
    ) {
        throw new Error('The court is no longer assigned.');
    }
    return {
        activity: destination.activity,
        matchId: destination.matchId,
        returnUrl: verifyReturnUrl(destination.returnUrl, destination.lobby)
    };
}

function verifyReturnUrl(value: string, lobby: GroupRef) {
    const url = new URL(value);
    if (
        !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search ||
        url.hash !== '#returnCourt=' + encodeURIComponent(lobby.groupId)
    ) {
        throw new TypeError('Invalid return destination');
    }
    return url.href;
}

async function connectGuest(
    roomRef: GroupRef,
    access: RoomGuestAccess,
    signal: AbortSignal
): Promise<ConnectedGameGuest> {
    await rallar.auth.activateGuest({ room: roomRef, access, username: 'Game guest' });
    signal.throwIfAborted();

    const { group, members } = await connectSeat(roomRef, access.sessionId, signal);
    const role = members.find((member) => member.principalId === access.clientId && member.status === 'active')?.role;
    if (!role || !isSameGroupRef(roomRef, group)) {
        throw new Error('The room or seat is unavailable.');
    }

    return { group, role };
}

async function connectSeat(roomRef: GroupRef, sessionId: string, signal: AbortSignal) {
    const started = await rallar.start({ connect: true, refreshRooms: false, signal });
    signal.throwIfAborted();
    if (started.session?.sessionId !== sessionId || !started.connected) {
        throw new Error('The guest session could not connect.');
    }
    const snapshot = await rallar.rooms.join(roomRef, {
        presenceOnly: true,
        preserveCurrentMembership: true,
        signal
    });
    signal.throwIfAborted();
    return snapshot;
}
