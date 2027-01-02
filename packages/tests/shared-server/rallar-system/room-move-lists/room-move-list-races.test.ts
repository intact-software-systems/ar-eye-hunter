import { ROOM_MOVE_LISTS_NAMESPACE, ROOM_MOVES_NAMESPACE } from '@shared-server/rallar-system/room-move-lists/room-move-list-storage.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { decodeViewInvalidationMessage } from '@shared/api/views/view-invalidation.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRoomMoveListFixture, MOVE_LIST_ROOM, type RoomMoveListFixture } from './room-move-list-fixture.ts';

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

async function readNotices() {
    const rows = await room.storage.sql<{ resource: string; }[]>`
        select ri_resource as resource from resource_inbox where ri_type_id = ${EnqueuedType.WS_OUTBOX}`;
    return rows.map(({ resource }) => decodeViewInvalidationMessage(decodePersistedALMessage(resource)));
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
            const stored = (await room.moveLists.findList(MOVE_LIST_ROOM))!;
            await room.runtime.upsertIfRevision({
                namespace: ROOM_MOVE_LISTS_NAMESPACE,
                key: stored.entry.key,
                value: JSON.stringify({ ...stored.value, lastNumber: 1 }),
                expireAtTimestamp: stored.entry.expireAtTimestamp,
                expectedRevision: stored.entry.revision
            });
        });
        expect(await room.run(lost)).toEqual({ status: 'refused', code: 'number-conflict' });
        expect(await room.runtime.findAllEntries(ROOM_MOVES_NAMESPACE)).toEqual([]);
    });

    it('gives six moves for any place that come at the same moment each a place of its own', async () => {
        const players = ['ada', 'ben', 'cleo', 'dot', 'eli', 'fay'];
        await room.storage.close();
        room = await createRoomMoveListFixture({ ada: 'owner', ben: 'member', cleo: 'member', dot: 'member', eli: 'member', fay: 'member' });
        await room.open('ada');
        const commands = players.map((name) => room.command(name, { action: 'append', listId: 'list-1', value: name }));
        const outcomes = await Promise.all(commands.map((command) => room.run(command)));
        const { list, moves } = await room.moveLists.readPage(MOVE_LIST_ROOM, 1);
        expect(list?.lastNumber).toBe(6);
        expect(moves.map(({ value }) => value).toSorted()).toEqual(players);
        expect(outcomes).toEqual(players.map((name) => ({ status: 'appended', move: moves.find(({ value }) => value === name) })));

        expect(await Promise.all(commands.map((command) => room.run(command)))).toEqual(outcomes);
        expect((await room.moveLists.readPage(MOVE_LIST_ROOM, 1)).moves).toHaveLength(6);
    });

    it('adds a move for any place after the one that came between its read and its write', async () => {
        await room.open('ada');
        const between = room.command('ben', { action: 'append', listId: 'list-1', value: 'between' });
        changeAfterRead(async () => {
            expect(await room.run(between)).toMatchObject({ move: { number: 1 } });
        });
        expect(await room.run(room.command('ada', { action: 'append', listId: 'list-1', value: 'after' })))
            .toMatchObject({ status: 'appended', move: { number: 2, value: 'after' } });
        expect(await room.append('ada', 2)).toEqual({ status: 'refused', code: 'number-conflict' });
    });

    it.each(['leaves', 'disconnects'] as const)('rolls a move back when its player %s before the write', async (departure) => {
        await room.open('ada');
        changeAfterRead(() => departure === 'leaves' ? room.leave('ben') : room.setPresent('ben', false));
        expect(await room.append('ben', 1)).toEqual({ status: 'refused', code: 'not-present-player' });
        expect((await room.moveLists.readPage(MOVE_LIST_ROOM, 1)).moves).toEqual([]);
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
        const notices = await readNotices();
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
        await room.retire();
        expect(await room.groups.findGroup(MOVE_LIST_ROOM)).toBeUndefined();
        await expectNoMoveListRows();
    });

    it('leaves no row behind for a move whose room is deleted before the write', async () => {
        changeAfterRead(() => room.retire());
        expect(await room.append('ada', 3)).toEqual({ status: 'refused', code: 'not-present-player' });
        await expectNoMoveListRows();
    });
});
