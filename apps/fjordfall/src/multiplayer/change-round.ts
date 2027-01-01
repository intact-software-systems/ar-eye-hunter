import type { RoomSession } from './room-session.ts';

/** Enters the world or returns to Build, after the edits that wait to be saved. */
export function changeRound(room: RoomSession, playing: boolean) {
    if (room.document.busy) {
        room.tell('An edit is still being saved. The world opens after that.');
    }
    return room.document.onTurn(() => {
        if (room.closed || room.offline) {
            return;
        }
        if (room.edits.saving) {
            room.tell('Your edit is being saved. Enter the world again after that.');
            return;
        }
        room.transition(room.round + 1, playing);
        room.presence.beat();
    });
}
