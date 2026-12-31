import type { RoomSession } from '../room-session.ts';

/** Why the room cannot go back to an earlier version now, or `undefined` when it can. */
export function resolveRestoreRefusal(room: RoomSession): string | undefined {
    if (!room.host || room.closed || room.offline) {
        return 'Only the connected owner can restore versions.';
    }
    if (room.play) {
        return 'End play before restoring a version.';
    }
    if (room.edits.saving || room.leases.list.length) {
        return 'Wait for pending edits and workshops to finish.';
    }
    return undefined;
}
