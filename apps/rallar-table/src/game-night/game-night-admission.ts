import { isDefinitiveApiMutationFailure } from '@shared-web/browser/api/is-definitive-api-mutation-failure.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { GuestRoomRequests } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { readGuestAdmission, startGuestAdmission } from '@shared-web/browser/rooms/events/guest-admission.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import { isGuestInvitationVerifier, isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';

import type { GameNightVisit, InvitedGameNightVisit } from './event.ts';
import { gameNightNavigation, readPartyId } from './game-night-navigation.ts';
import { forgetRoomVisit } from './game-night-visits.ts';

export type GameNightAdmission =
    | { readonly visit: GameNightVisit; readonly pendingRequestId?: never; }
    | { readonly visit: InvitedGameNightVisit; readonly pendingRequestId: string; };

export async function readAdmission(lobby: GroupRef): Promise<GameNightAdmission | undefined> {
    const guest = new GuestRoomRequests(lobby, 'room');
    const raw = await browserCredentialStore.read(guest.key + '.table-visit');
    if (!raw) {
        return;
    }
    let saved: ApiJsonValue;
    try {
        saved = JSON.parse(raw);
    }
    catch {
        return;
    }
    if (!isApiJsonObject(saved) || !isRoomGuestDisplayName(saved.displayName)) {
        return;
    }
    if (saved.invitationSecret === null && saved.pendingRequestId === undefined) {
        return {
            visit: {
                lobby,
                displayName: saved.displayName,
                invitationSecret: null,
                sourceParty: readPartyId(saved.sourceParty)
            }
        };
    }
    if (!isGuestInvitationVerifier(saved.invitationSecret)) {
        return;
    }
    const visit = { lobby, displayName: saved.displayName, invitationSecret: saved.invitationSecret };
    return isApiMutationRequestId(saved.pendingRequestId)
        ? { visit, pendingRequestId: saved.pendingRequestId }
        : { visit: { ...visit, sourceParty: readPartyId(saved.sourceParty) } };
}

export async function saveAdmission(admission: GameNightAdmission, signal: AbortSignal) {
    const { lobby } = admission.visit;
    const guest = new GuestRoomRequests(lobby, 'room');
    signal.throwIfAborted();
    await browserCredentialStore.write(guest.key + '.table-visit', toSavedAdmission(admission));
    signal.throwIfAborted();
    gameNightNavigation.activate(lobby.groupId);
}

function toSavedAdmission({ visit, pendingRequestId }: GameNightAdmission) {
    const { displayName, invitationSecret } = visit;
    const sourceParty = pendingRequestId ? undefined : visit.sourceParty;
    return JSON.stringify({ displayName, invitationSecret, pendingRequestId, sourceParty });
}

export async function saveApprovedVisit(lobby: GroupRef, displayName: string, signal: AbortSignal) {
    const access = await new GuestEventTransfer(lobby).savedAccess();
    if (!access) {
        throw new Error('Missing approved Game Night access.');
    }
    await saveAdmission({ visit: { lobby, displayName, invitationSecret: null } }, signal);
}

export async function startAdmission(visit: InvitedGameNightVisit, signal: AbortSignal): Promise<GameNightAdmission> {
    // Only an explicit Join can create a new proof or request.
    const requestId = await startGuestAdmission(visit, '.table-join');
    const admission = { visit, pendingRequestId: requestId };
    await saveAdmission(admission, signal);
    return admission;
}

export async function readAdmissionAccess(admission: GameNightAdmission, signal: AbortSignal) {
    const { visit, pendingRequestId } = admission;
    const { lobby } = visit;
    if (pendingRequestId === undefined) {
        return new GuestEventTransfer(lobby).savedAccess();
    }
    try {
        const access = await readGuestAdmission(visit, pendingRequestId, signal);
        if (access) {
            await saveAdmission({ visit }, signal);
        }
        return access;
    }
    catch (error) {
        if (error instanceof Error && isDefinitiveApiMutationFailure(error)) {
            const guest = new GuestRoomRequests(lobby, 'room');
            await browserCredentialStore.removeIfEqual(guest.key + '.table-visit', toSavedAdmission(admission));
            await forgetRoomVisit('game-night', lobby.groupId);
        }
        throw error;
    }
}
