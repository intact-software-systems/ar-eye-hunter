import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { isDefinitiveApiMutationFailure } from '@shared-web/browser/api/is-definitive-api-mutation-failure.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { readGuestAdmission, startGuestAdmission } from '@shared-web/browser/rooms/events/guest-admission.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { hashRoomInvitationSecret, type RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

/** A person at the door waits no longer than this before the page says that the server cannot be reached. */
const JOIN_TIMEOUT_MS = 15_000;

export type JoinRefusal = 'room-full' | 'invitation-ended' | 'unreachable';

interface AdmitGuestInput {
    readonly roomRef: GroupRef;
    readonly invitationSecret: string;
    readonly displayName: string;
}

/** Takes a seat with the invitation. The browser keeps the seat, so a reload of the page needs no invitation. */
export async function admitGuest(input: AdmitGuestInput): Promise<Either<JoinRefusal, RoomGuestAccess>> {
    const { roomRef, invitationSecret, displayName } = input;
    // A request repeated with another invitation is another request, so each invitation has its own slot.
    const slot = '.stage-join.' + await hashRoomInvitationSecret(invitationSecret);
    try {
        const requestId = await startGuestAdmission({ lobby: roomRef, displayName }, slot);
        const access = await readGuestAdmission(
            { lobby: roomRef, displayName, invitationSecret },
            requestId,
            AbortSignal.timeout(JOIN_TIMEOUT_MS)
        );
        return access ? Either.ofRight(access) : Either.ofLeft('unreachable');
    }
    catch (error) {
        const failure = toError(error);
        // The server answers a repeated request as before, so the next try after its refusal is a new request.
        if (isDefinitiveApiMutationFailure(failure)) {
            await browserCredentialStore.remove(guestRoomProofKey(roomRef) + slot);
        }
        return Either.ofLeft(toJoinRefusal(failure));
    }
}

function toJoinRefusal(error: Error): JoinRefusal {
    if (!(error instanceof ApiHttpError)) {
        return 'unreachable';
    }
    if (error.mutationFailure?.code === 'group-full') {
        return 'room-full';
    }
    return [400, 401, 403, 404, 410].includes(error.status) ? 'invitation-ended' : 'unreachable';
}
