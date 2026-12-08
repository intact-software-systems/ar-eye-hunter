import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import {
    isGuestInvitationVerifier,
    isRoomGuestAccess
} from '@shared/api/room-guests/invitation.ts';
import type { RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { Try } from '@shared/resilience/Either.ts';

/** A claimed seat. Only the host's seat keeps the room's invitation secret, to share the link again after a reload. */
export interface WorkshopSeat {
    readonly access: RoomGuestAccess;
    readonly invitationSecret: string | undefined;
}

/** A redemption in flight, bound to the invitation it redeems so another invitation starts a new request. */
export interface WorkshopSeatRedemption {
    readonly invitationVerifier: string;
    readonly guestSecret: string;
    readonly requestId: string;
}

export type WorkshopSeatRecord = WorkshopSeat | WorkshopSeatRedemption;

export function toWorkshopSeatKey(groupId: string): string {
    return 'dropworks.seat.' + groupId;
}

/** A record this build cannot read counts as no record, so the player can claim the seat again. */
export function decodeWorkshopSeatRecord(stored: string | null): WorkshopSeatRecord | undefined {
    const value = stored === null ? undefined : Try.compute<unknown>(() => JSON.parse(stored)).right;
    if (!isApiJsonObject(value)) {
        return undefined;
    }
    const { access, invitationSecret, invitationVerifier, guestSecret, requestId } = value;
    if (isRoomGuestAccess(access)) {
        return invitationSecret === undefined || isGuestInvitationVerifier(invitationSecret)
            ? { access, invitationSecret }
            : undefined;
    }
    return isGuestInvitationVerifier(invitationVerifier) && isGuestInvitationVerifier(guestSecret) &&
            typeof requestId === 'string' && requestId.length > 0
        ? { invitationVerifier, guestSecret, requestId }
        : undefined;
}

/**
 * Retries the stored redemption only for the invitation it was made with: the server keeps each request id's
 * first body, so the same id with another invitation is refused as a conflict.
 */
export function resolveWorkshopSeatRedemption(
    stored: WorkshopSeatRecord | undefined,
    candidate: WorkshopSeatRedemption
): WorkshopSeatRedemption {
    if (stored === undefined || 'access' in stored) {
        return candidate;
    }
    return stored.invitationVerifier === candidate.invitationVerifier
        ? stored
        : { ...candidate, guestSecret: stored.guestSecret };
}
