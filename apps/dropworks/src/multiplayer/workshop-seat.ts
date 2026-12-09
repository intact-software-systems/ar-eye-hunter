import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import {
    isGuestInvitationVerifier,
    isRoomGuestAccess
} from '@shared/api/room-guests/invitation.ts';
import type { RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { resolveRoomGuestRedemption } from '@shared/api/room-guests/resolve-room-guest-redemption.ts';
import type { RoomGuestRedemption } from '@shared/api/room-guests/resolve-room-guest-redemption.ts';
import { Try } from '@shared/resilience/Either.ts';

/** A claimed seat. Only the host's seat keeps the room's invitation secret, to share the link again after a reload. */
export interface WorkshopSeat {
    readonly access: RoomGuestAccess;
    readonly invitationSecret: string | undefined;
}

/** A claimed seat, or a redemption in flight bound to the invitation it redeems. */
export type WorkshopSeatRecord = WorkshopSeat | RoomGuestRedemption;

export function toWorkshopSeatKey(groupId: string): string {
    return 'dropworks.seat.' + groupId;
}

/** A record this build cannot read counts as no record, so the player can claim the seat again. */
export function decodeWorkshopSeatRecord(stored: string | null): WorkshopSeatRecord | undefined {
    const value = stored === null ? undefined : Try.compute<ApiJsonValue>(() => JSON.parse(stored)).right;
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

/** A seat another tab claimed meanwhile is kept, so two tabs never redeem two seats; otherwise the binding rule picks. */
export function resolveWorkshopSeatRecord(
    stored: WorkshopSeatRecord | undefined,
    candidate: RoomGuestRedemption
): WorkshopSeatRecord {
    return stored !== undefined && 'access' in stored ? stored : resolveRoomGuestRedemption(stored, candidate);
}
