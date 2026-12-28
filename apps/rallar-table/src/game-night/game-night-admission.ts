import { isDefinitiveApiMutationFailure } from '@shared-web/browser/api/is-definitive-api-mutation-failure.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { GuestRoomRequests } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { redeemRoomGuestInvitation } from '@shared-web/browser/rooms/entry/redeem-guest-invitation.ts';
import { saveEventGuestAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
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
    const guest = new GuestRoomRequests(visit.lobby, 'room');
    await guest.proof();
    const { requestId } = await guest.decide('.table-join', 'join', '', visit.displayName);
    const admission = { visit, pendingRequestId: requestId };
    await saveAdmission(admission, signal);
    return admission;
}

// The high-level transfer join omits displayName. Keep its proof and grant store for named admissions.
export async function readAdmissionAccess(admission: GameNightAdmission, signal: AbortSignal) {
    const { visit, pendingRequestId } = admission;
    const { lobby } = visit;
    let access = await new GuestEventTransfer(lobby).savedAccess();
    if (pendingRequestId === undefined) {
        return access;
    }
    if (!access) {
        const { displayName, invitationSecret } = visit;
        const guest = new GuestRoomRequests(lobby, 'room');
        const guestSecret = await browserCredentialStore.read(guest.key);
        if (!isGuestInvitationVerifier(guestSecret)) {
            return;
        }
        signal.throwIfAborted();
        try {
            access = await redeemRoomGuestInvitation(lobby, { guestSecret, displayName, invitationSecret }, {
                requestId: pendingRequestId,
                signal
            });
        }
        catch (error) {
            if (error instanceof Error && isDefinitiveApiMutationFailure(error)) {
                await browserCredentialStore.removeIfEqual(guest.key + '.table-visit', toSavedAdmission(admission));
                await forgetRoomVisit('game-night', lobby.groupId);
            }
            throw error;
        }
        await saveEventGuestAccess(guest.key, access);
    }
    await saveAdmission({ visit }, signal);
    return access;
}
