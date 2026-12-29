import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

import { ApiHttpError } from '../../api/http-error.ts';
import type { GroupRef } from '../room-group-state-translation.ts';
import type { RallarRoomEntry } from './rallar-room-entry.ts';
import { decodeRoomEntryDestination } from './room-entry-validation.ts';

/** What the player is told when a room did not let them in; `roomRef` is null when the server chose the room. */
export function toRoomEntryFailure(
    error: Error,
    roomRef: GroupRef | null,
    participation: RallarRoomEntry.Destination['participation']
): RallarRoomEntry.Failure {
    if (
        'joinedRoom' in error && error.joinedRoom && typeof error.joinedRoom === 'object' &&
        'group' in error.joinedRoom
    ) {
        const admitted = decodeRoomEntryDestination({
            intent: 'join',
            roomRef: error.joinedRoom.group,
            joinCode: null,
            participation: 'preserve',
            preserveCurrentMembership: false
        }).right;
        if (admitted && (!roomRef || isSameGroupRef(admitted.roomRef, roomRef))) {
            return {
                kind: 'partial',
                message: error.name === 'RallarRoomSwitchPartialFailureError'
                    ? 'You entered this room, but leaving the previous room failed. Membership there may remain.'
                    : 'Room admission succeeded, but finishing entry failed. Retry to reconnect.',
                admittedRoom: admitted.roomRef,
                cause: error
            };
        }
    }
    if (error instanceof ApiHttpError && error.status === 429) {
        return {
            kind: 'transport',
            message: 'The server is taking no more entries right now. Wait a moment and retry.',
            admittedRoom: null,
            cause: error
        };
    }
    if (error instanceof ApiHttpError && error.mutationFailure?.code === 'group-full') {
        return {
            kind: 'denied',
            message: participation === 'spectator'
                ? 'All places to watch this room are taken. Try again later or choose another room.'
                : 'This room is full. Choose another one or start your own.',
            admittedRoom: null,
            cause: error
        };
    }
    if (error instanceof ApiHttpError && error.status >= 400 && error.status < 500 && error.status !== 408) {
        return {
            kind: 'denied',
            message: 'Room entry was denied. Check that the room and invitation or code are still valid.',
            admittedRoom: null,
            cause: error
        };
    }
    return {
        kind: 'transport',
        message: 'Could not enter the room. Check your connection and retry.',
        admittedRoom: null,
        cause: error
    };
}
