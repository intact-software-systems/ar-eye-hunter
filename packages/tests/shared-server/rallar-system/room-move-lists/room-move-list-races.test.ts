import { ROOM_MOVE_LISTS_NAMESPACE, ROOM_MOVES_NAMESPACE } from '@shared-server/rallar-system/room-move-lists/room-move-list-storage.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PLAYERS_ROOM } from '../room-players/room-players-fixture.ts';
import { createRoomMoveListFixture, type RoomMoveListFixture } from './room-move-list-fixture.ts';

let room: RoomMoveListFixture;
beforeEach(async () => {
    room = await createRoomMoveListFixture({ ada: 'owner', ben: 'member', eve: 'spectator' });
});
afterEach(async () => await room.storage.close());

/** Runs `change` between the command's last read and its write, once. */
function changeAfterRead(change: () => Promise<void>): void {
    const findList = room.moveLists.findList.bind(room.moveLists);
    vi.spyOn(room.moveLists, 'findList').mockImplementationOnce(async (roomRef) => {
        const list = await findList(roomRef);
        await change();
        return list;
    });
}

async function expectNoMoveListRows(): Promise<void> {
    expect(await room.runtime.findAllEntries(ROOM_MOVE_LISTS_NAMESPACE)).toEqual([]);
    expect(await room.runtime.findAllEntries(ROOM_MOVES_NAMESPACE)).toEqual([]);
}

describe('concurrent changes of a room move list', () => {
    it('accepts one of two moves for the same number and answers the other with a conflict', async () => {
        await room.open('ada');
        const lost = room.command('ada', { action: 'append', listId: 'list-1', expectedNumber: 1, value: 'lost' });
        changeAfterRead(async () => {
            const stored = (await room.moveLists.findList(PLAYERS_ROOM))!;
            await room.runtime.upsertIfRevision({
                namespace: ROOM_MOVE_LISTS_NAMESPACE,
                key: stored.entry.key,
                value: JSON.stringify({ ...stored.value, lastNumber: 1 }),
                expireAtTimestamp: stored.entry.expireAtTimestamp,
                expectedRevision: stored.entry.revision
            });
        });
        expect(await room.change(lost)).toEqual({ status: 'refused', code: 'number-conflict' });
        expect(await room.runtime.findAllEntries(ROOM_MOVES_NAMESPACE)).toEqual([]);
    });

    it.each(['leaves', 'disconnects'] as const)('rolls a move back when its player %s before the write', async (departure) => {
        await room.open('ada');
        changeAfterRead(() => departure === 'leaves' ? room.leave('ben') : room.setPresent('ben', false));
        expect(await room.append('ben', 1)).toEqual({ status: 'refused', code: 'not-present-player' });
        expect((await room.moveLists.readPage(PLAYERS_ROOM, 1)).moves).toEqual([]);
    });

    it('opens nothing in a room that changed before the write until the change was read', async () => {
        changeAfterRead(() => room.leave('ben'));
        expect(await room.open('ada')).toMatchObject({ status: 'opened', list: { seats: [{ seat: 1, principalId: 'ada' }] } });
    });
});

describe('notices of a room move list', () => {
    it('tells every active member, spectators included, once for each change and never for a refusal', async () => {
        await room.leave('eve');
        await room.open('ada');
        await room.append('ada', 1);
        await room.append('ada', 1);
        const notices = (await room.readNotices()).filter(({ resource }) => resource === 'room-move-list');
        expect(notices.map((notice) => notice.principalId).sort()).toEqual(['ada', 'ada', 'ben', 'ben']);
        expect(new Set(notices.map((notice) => notice.changeId)).size).toBe(2);
        expect(notices[0]).toMatchObject({ resource: 'room-move-list', groupId: 'room' });
        expect(JSON.stringify(notices)).not.toContain('step');
    });
});

describe('deletion of a room with a move list', () => {
    beforeEach(async () => {
        await room.open('ada');
        await room.append('ada', 1);
        await room.append('ben', 2);
    });

    it('deletes the list and every move with the room', async () => {
        await room.deleteRoom();
        expect(await room.groups.findGroup(PLAYERS_ROOM)).toBeUndefined();
        await expectNoMoveListRows();
    });

    it('leaves no row behind for a move whose room is deleted before the write', async () => {
        changeAfterRead(() => room.deleteRoom());
        expect(await room.append('ada', 3)).toEqual({ status: 'refused', code: 'not-present-player' });
        await expectNoMoveListRows();
    });
});
