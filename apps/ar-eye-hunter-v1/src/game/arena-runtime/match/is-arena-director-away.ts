import { rallar } from '@shared-web/browser/rallar.ts';
import {
    isRallarGroupDirectorSessionActive,
    readRallarGroupDirectorFromSnapshot
} from '@shared/api/group-director.ts';

/**
 * Whether the arena has no director in its presence: it names none, its seat was recorded lost, or the room's presence
 * no longer holds the appointed session, whose page disconnected or whose presence lease expired. That is judged from
 * the room the page holds, not from heartbeats: a page that cannot place the server's time reads no director as
 * active (`BrowserDirectorStatusRuntime`), so such a page judges nothing, and an owner page never takes over a director
 * still in the room (an owner or admin may appoint over a live director).
 */
export function isArenaDirectorAway(roomId: string): boolean {
    const { currentRoom, currentRoomRef } = rallar.rooms.state();
    if (!currentRoom || currentRoomRef?.groupId !== roomId || rallar.deadlineAfter(0) === undefined) {
        return false;
    }
    return !isRallarGroupDirectorSessionActive(currentRoom, readRallarGroupDirectorFromSnapshot(currentRoom));
}
