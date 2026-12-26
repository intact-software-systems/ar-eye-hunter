import { isApiAnswer } from '../../api/read-api-view.ts';
import type { BrowserRallarRooms } from '../browser-rallar-rooms.ts';

/**
 * Whether a leave that rejected is done all the same: the server keeps the membership of a room's last owner, and the
 * page forgets the room once their presence has ended (D1327). A page that is to return to the room names none for a
 * while, but the room stays its selected one.
 */
export function isRoomLeftByLastOwner(
    rooms: Pick<BrowserRallarRooms, 'selected' | 'state'>,
    roomId: string,
    failure: Error
): boolean {
    const held = rooms.selected()?.groupId ?? rooms.state().currentRoomId;
    return isApiAnswer(failure, [403]) && held !== roomId;
}
