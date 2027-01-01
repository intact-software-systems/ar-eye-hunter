import { rallar } from '@shared-web/browser/rallar.ts';

import { leaveTable, type TableRoom } from '../table-room.ts';

/**
 * Ends the table for both players. An owner cannot leave a room, and an archived room is gone without a word for a
 * friend who is away. So the owner hands it over first: the friend finds an empty seat, and closes the room.
 */
export async function endKeptTable(table: TableRoom): Promise<void> {
    const { room, temporary } = table;
    const snapshot = room.snapshot();
    const me = rallar.session()?.clientId;
    const friend = snapshot?.members.find(({ principalId, status }) => principalId !== me && status === 'active');
    if (!temporary && friend && snapshot?.group.ownerPrincipalId === me) {
        await rallar.rooms.transferOwnership(room.roomRef, friend.principalId);
        await room.leave();
        return;
    }
    await leaveTable(table);
}
