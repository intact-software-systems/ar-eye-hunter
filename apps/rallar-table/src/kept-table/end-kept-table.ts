import { rallar } from '@shared-web/browser/rallar.ts';

import { leaveTable, type TableRoom } from '../table-room.ts';
import type { TableEnding } from './end-table.tsx';

/**
 * Ends the table for both players. An owner cannot leave a room, and an archived room is gone without a word for a
 * friend who is away. So the owner hands a game over first: the friend finds an empty seat, and closes the room.
 * While the table waits for its game there is nothing to hand over: an owner closes it, and a friend frees the seat.
 * An end that is given up through `signal` asks the server nothing more.
 */
export async function endKeptTable(table: TableRoom, ending: TableEnding, signal?: AbortSignal): Promise<void> {
    const { room, temporary } = table;
    if (temporary || ending === 'table') {
        await leaveTable(table, signal);
        return;
    }
    // The page forgets a room that it heard nothing of for a while.
    const snapshot = room.snapshot() ?? (await room.refresh({ signal })).snapshot();
    const me = rallar.session()?.clientId;
    const friend = snapshot?.members.find(({ principalId, status }) => principalId !== me && status === 'active');
    if (friend && snapshot?.group.ownerPrincipalId === me) {
        await rallar.rooms.transferOwnership(room.roomRef, friend.principalId, { signal });
        await room.leave({ signal });
        return;
    }
    await leaveTable(table, signal);
}
