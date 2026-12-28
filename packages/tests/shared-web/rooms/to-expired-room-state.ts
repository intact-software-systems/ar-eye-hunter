import type { RallarRoomState } from '@shared-web/browser/rooms/rallar-room-contracts.ts';

/** What the page reports of its room from when the room's cached snapshot expired until the server answers (D1363). */
export function toExpiredRoomState(state: RallarRoomState): RallarRoomState {
    return {
        rooms: state.rooms.filter((room) => room.roomId !== state.currentRoomId),
        currentRoomId: undefined,
        currentRoomRef: undefined,
        currentRoom: undefined,
        shownRoom: state.currentRoom,
        members: []
    };
}
