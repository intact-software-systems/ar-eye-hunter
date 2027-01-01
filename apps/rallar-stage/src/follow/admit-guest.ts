import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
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
    try {
        // A request repeated with another invitation is another request, so each invitation has its own slot.
        const slot = '.stage-join.' + await hashRoomInvitationSecret(invitationSecret);
        const requestId = await startGuestAdmission({ lobby: roomRef, displayName }, slot);
        const access = await readGuestAdmission(
            { lobby: roomRef, displayName, invitationSecret },
            requestId,
            AbortSignal.timeout(JOIN_TIMEOUT_MS)
        );
        return access ? Either.ofRight(access) : Either.ofLeft('unreachable');
    }
    catch (error) {
        return Either.ofLeft(toJoinRefusal(toError(error)));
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
