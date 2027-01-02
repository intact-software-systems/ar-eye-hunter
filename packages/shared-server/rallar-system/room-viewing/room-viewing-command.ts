import { requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import { decodeRoomViewingChange, type RoomViewingChange } from '@shared/api/room-viewing/room-viewing-change.ts';

import { decodeRoomPlayerCommand, type RoomPlayerCommand } from '../room-players/room-player-command.ts';

export interface RoomViewingCommand extends RoomPlayerCommand<RoomViewingChange> {
    /** The id to use if this change starts or renews the viewing. Null until the change is admitted. */
    readonly newViewingId: string | null;
}

export function decodeRoomViewingCommand(value: unknown): RoomViewingCommand {
    const { newViewingId, ...command } = requireRecord(value, 'Room viewing command');
    if (newViewingId !== null) {
        requireString(newViewingId, 'New room viewing id');
    }
    return {
        ...decodeRoomPlayerCommand(command, decodeRoomViewingChange, 'Room viewing command'),
        newViewingId
    };
}
