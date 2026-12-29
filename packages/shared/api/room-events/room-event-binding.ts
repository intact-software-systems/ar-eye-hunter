import { isApiJsonObject } from '../api-json-value.ts';
import {
    requireExactOptionalKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '../exact-object-decoding.ts';
import { decodeCourtDestination, type CourtDestination } from './court-destination.ts';

/** A room owned by the event lifecycle. Its organizer may enter a court as a player only while assigned. */
export interface RoomEventBinding {
    readonly destination?: CourtDestination;
    readonly guestHosted?: true;
    readonly opposing?: true;
    readonly lobbyGroupId: string;
    readonly recoverOrganizer?: true;
    readonly organizerPlaying: boolean;
    readonly emptyReturnWindowMs: number;
}

export function validatedRoomEventFields(group: object): readonly string[] {
    if (!('eventRoom' in group)) {
        return [];
    }
    const value = requireRecord(group.eventRoom, 'Event room binding');
    const flags = ['recoverOrganizer', 'guestHosted', 'opposing'];
    requireExactOptionalKeys({
        value,
        required: ['lobbyGroupId', 'organizerPlaying', 'emptyReturnWindowMs'],
        optional: [...flags, 'destination'],
        label: 'Event room binding'
    });
    if (
        flags.some((key) => Object.hasOwn(value, key) && value[key] !== true) ||
        (value.opposing && (!value.guestHosted || 'guestInvitation' in group))
    ) {
        throw new TypeError('Invalid event room fields.');
    }
    if (value.destination !== undefined) {
        const { lobby, room } = decodeCourtDestination(value.destination);
        if (
            !isApiJsonObject(group) || !value.guestHosted || value.organizerPlaying ||
            lobby.groupId !== value.lobbyGroupId ||
            group.applicationId !== room.applicationId || group.workspaceId !== room.workspaceId ||
            group.groupId !== room.groupId
        ) {
            throw new TypeError('Invalid destination binding.');
        }
    }
    requireString(value.lobbyGroupId, 'Event lobby');
    requirePositiveInteger(value.emptyReturnWindowMs, 'Empty return window');
    if (
        !('kind' in group) || group.kind !== 'room' || !('expiresAtEpochMs' in group) ||
        !Number.isSafeInteger(group.expiresAtEpochMs) ||
        typeof value.organizerPlaying !== 'boolean'
    ) {
        throw new TypeError('Invalid event room binding or closing time.');
    }
    return ['eventRoom'];
}

/** The court owner retains its administrative membership while every playing seat is available. */
export function hasOffCourtOrganizer(group: object): boolean {
    if (!('eventRoom' in group) || !('groupId' in group)) {
        return false;
    }
    const room = group.eventRoom;
    return isApiJsonObject(room) && typeof room.lobbyGroupId === 'string' &&
        room.lobbyGroupId !== group.groupId && room.organizerPlaying === false;
}
