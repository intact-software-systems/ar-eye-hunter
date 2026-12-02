import { isApiJsonObject } from '../api-json-value.ts';
import { requirePositiveInteger, requireRecord, requireString } from '../exact-object-decoding.ts';

/** A room owned by the event lifecycle. Its organizer may enter a court as a player only while assigned. */
export interface RoomEventBinding {
    readonly guestHosted?: true;
    readonly lobbyGroupId: string;
    readonly recoverOrganizer?: true;
    readonly organizerPlaying: boolean;
    readonly emptyReturnWindowMs: number;
}

export function validatedRoomEventFields(group: object): readonly string[] {
    if (!('eventRoom' in group)) return [];
    const value = requireRecord(group.eventRoom, 'Event room binding');
    const hasRecovery = Object.hasOwn(value, 'recoverOrganizer');
    const hasGuestHost = Object.hasOwn(value, 'guestHosted');
    if (Object.keys(value).length !== 3 + Number(hasRecovery) + Number(hasGuestHost) ||
        (hasRecovery && value.recoverOrganizer !== true) || (hasGuestHost && value.guestHosted !== true)) {
        throw new TypeError('Invalid event room fields.');
    }
    requireString(value.lobbyGroupId, 'Event lobby');
    requirePositiveInteger(value.emptyReturnWindowMs, 'Empty return window');
    if (!('kind' in group) || group.kind !== 'room' || !('expiresAtEpochMs' in group) || !Number.isSafeInteger(group.expiresAtEpochMs) ||
        typeof value.organizerPlaying !== 'boolean') {
        throw new TypeError('Invalid event room binding or closing time.');
    }
    return ['eventRoom'];
}

/** The court owner retains its administrative membership while every playing seat is available. */
export function hasOffCourtOrganizer(group: object): boolean {
    if (!('eventRoom' in group) || !('groupId' in group)) return false;
    const room = group.eventRoom;
    return isApiJsonObject(room) && typeof room.lobbyGroupId === 'string' &&
        room.lobbyGroupId !== group.groupId && room.organizerPlaying === false;
}
