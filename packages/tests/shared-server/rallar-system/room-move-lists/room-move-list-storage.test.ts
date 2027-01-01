import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { RoomMoveListRepository } from '@shared-server/rallar-system/room-move-lists/room-move-list-repository.ts';
import {
    ROOM_MOVE_LISTS_NAMESPACE,
    ROOM_MOVES_NAMESPACE,
    roomMoveStorageKey
} from '@shared-server/rallar-system/room-move-lists/room-move-list-storage.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { expect, it } from 'vitest';

import { createAuthorityHarness } from '../group-state/inbox/group-state-inbox-test-runtime.ts';

const roomRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const head = {
    roomRef,
    listId: 'list-1',
    rulesId: 'rules@1',
    seats: [{ seat: 1, principalId: 'ada' }],
    openedAtEpochMs: 1,
    lastNumber: 1,
    listBytes: 1,
    reports: []
};
const move = { roomRef, move: { number: 1, seat: 1, acceptedAtEpochMs: 2, value: 0 } };

async function createStoredList(rows: { readonly head: object; readonly move: object; }) {
    const { runtimeRepository: runtime, repository } = await createAuthorityHarness([]);
    const expireAtTimestamp = NEVER_EXPIRE_AT_TIMESTAMP;
    await runtime.upsert({ namespace: ROOM_MOVE_LISTS_NAMESPACE, key: 'app=app:ws=workspace:group=room', value: JSON.stringify(rows.head), expireAtTimestamp });
    await runtime.upsert({ namespace: ROOM_MOVES_NAMESPACE, key: roomMoveStorageKey(roomRef, 1), value: JSON.stringify(rows.move), expireAtTimestamp });
    return { moveLists: new RoomMoveListRepository(runtime), groups: repository satisfies Pick<GroupStateRepository, 'readRetirementEntries'> };
}

it('reads a stored list with its move', async () => {
    const { moveLists } = await createStoredList({ head, move });
    expect(await moveLists.readPage(roomRef, 1)).toMatchObject({ list: { listId: 'list-1', lastNumber: 1, result: null }, moves: [move.move] });
});

it.each([
    { head: { ...head, roomRef: { ...roomRef, groupId: 'other' } }, move },
    { head: { ...head, extra: true }, move },
    { head: { ...head, lastNumber: -1 }, move },
    { head: { ...head, reports: [{ seat: 0, value: 0 }] }, move },
    { head, move: { ...move, roomRef: { ...roomRef, workspaceId: 'other' } } },
    { head, move: { ...move, move: { ...move.move, seat: 0 } } }
])('fails closed for a read and for the room\'s deletion on the stored rows %j', async (rows) => {
    const { moveLists, groups } = await createStoredList(rows);
    await expect(moveLists.readPage(roomRef, 1)).rejects.toThrow();
    await expect(groups.readRetirementEntries(roomRef)).rejects.toMatchObject({ code: 'group-state-repository-invariant-corruption' });
});
