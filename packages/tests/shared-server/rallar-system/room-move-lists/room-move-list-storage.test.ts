import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { RoomMoveListRepository } from '@shared-server/rallar-system/room-move-lists/room-move-list-repository.ts';
import {
    ROOM_MOVE_LISTS_NAMESPACE,
    ROOM_MOVES_NAMESPACE,
    ROOM_SHARES_NAMESPACE,
    roomMoveStorageKey,
    roomSharesStorageKey
} from '@shared-server/rallar-system/room-move-lists/room-move-list-storage.ts';
import {
    ROOM_TURN_ALERTS_NAMESPACE,
    roomTurnAlertsStorageKey
} from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-storage.ts';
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

const shares = { roomRef, deal: 1, pass: null, dealt: [['a']], passed: [null], pile: ['b'] };

async function createStoredList(rows: { readonly head: object; readonly move: object; readonly shares?: object; }) {
    const { runtimeRepository: runtime, repository } = await createAuthorityHarness([]);
    const expireAtTimestamp = NEVER_EXPIRE_AT_TIMESTAMP;
    await runtime.upsert({ namespace: ROOM_MOVE_LISTS_NAMESPACE, key: 'app=app:ws=workspace:group=room', value: JSON.stringify(rows.head), expireAtTimestamp });
    await runtime.upsert({ namespace: ROOM_MOVES_NAMESPACE, key: roomMoveStorageKey(roomRef, 1), value: JSON.stringify(rows.move), expireAtTimestamp });
    if (rows.shares) {
        await runtime.upsert({
            namespace: ROOM_SHARES_NAMESPACE,
            key: roomSharesStorageKey(roomRef, 1),
            value: JSON.stringify(rows.shares),
            expireAtTimestamp
        });
    }
    return { moveLists: new RoomMoveListRepository(runtime), groups: repository satisfies Pick<GroupStateRepository, 'readRetirementEntries'> };
}

it('reads a stored list with its move', async () => {
    const { moveLists } = await createStoredList({ head, move });
    expect(await moveLists.readPage(roomRef, 1)).toMatchObject({ list: { listId: 'list-1', lastNumber: 1, result: null }, moves: [move.move] });
});

it('fails closed for a read of a move that no longer decodes, and deletes it with its room', async () => {
    const { moveLists, groups } = await createStoredList({ head, move: { ...move, move: { ...move.move, seat: 0 } } });
    await expect(moveLists.readPage(roomRef, 1)).rejects.toThrow();
    const entries = await groups.readRetirementEntries(roomRef);
    expect(entries.map(({ namespace }) => namespace).sort()).toEqual([ROOM_MOVE_LISTS_NAMESPACE, ROOM_MOVES_NAMESPACE]);
});

it.each([
    { ...shares, pile: 'b' },
    { ...shares, pile: ['b', 'b'] }
])('fails closed for a read of the share in the malformed row %j, and deletes it with its room', async (stored) => {
    const { moveLists, groups } = await createStoredList({ head, move, shares: stored });
    await expect(moveLists.readOwnShare(roomRef, 1, 'ada')).rejects.toThrow('Stored pile');
    const entries = await groups.readRetirementEntries(roomRef);
    expect(entries.map(({ namespace }) => namespace).sort()).toEqual([ROOM_MOVE_LISTS_NAMESPACE, ROOM_MOVES_NAMESPACE, ROOM_SHARES_NAMESPACE]);
});

it('reads a stored share, and fails closed for a read and for the room\'s deletion when its row names another room', async () => {
    const own = await createStoredList({ head, move, shares });
    expect((await own.moveLists.readOwnShare(roomRef, 1, 'ada')).right).toEqual({ deal: 1, values: ['a'], passed: null });
    const foreign = await createStoredList({ head, move, shares: { ...shares, roomRef: { ...roomRef, groupId: 'other' } } });
    await expect(foreign.moveLists.readOwnShare(roomRef, 1, 'ada')).rejects.toThrow();
    await expect(foreign.groups.readRetirementEntries(roomRef)).rejects.toMatchObject({ code: 'group-state-repository-invariant-corruption' });
});

it('fails closed for the room\'s deletion on turn alerts that name another player', async () => {
    const { runtimeRepository: runtime, repository } = await createAuthorityHarness([]);
    const subscription = { endpoint: 'https://web.push.apple.com/ada', p256dh: 'B' + 'A'.repeat(86), auth: 'A'.repeat(22) };
    const store = (principalId: string) =>
        runtime.upsert({
            namespace: ROOM_TURN_ALERTS_NAMESPACE,
            key: roomTurnAlertsStorageKey(roomRef, 'ada'),
            value: JSON.stringify({ roomRef, principalId: 'ada', devices: [{ principalId, revision: 1, subscription }] }),
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        });
    await store('ada');
    expect((await repository.readRetirementEntries(roomRef)).map(({ namespace }) => namespace)).toEqual([ROOM_TURN_ALERTS_NAMESPACE]);
    await store('ben');
    await expect(repository.readRetirementEntries(roomRef)).rejects.toMatchObject({ code: 'group-state-repository-invariant-corruption' });
});

it.each([
    { head: { ...head, roomRef: { ...roomRef, groupId: 'other' } }, move },
    { head: { ...head, extra: true }, move },
    { head: { ...head, lastNumber: -1 }, move },
    { head: { ...head, reports: [{ seat: 0, value: 0 }] }, move },
    { head, move: { ...move, roomRef: { ...roomRef, workspaceId: 'other' } } }
])('fails closed for a read and for the room\'s deletion on the stored rows %j', async (rows) => {
    const { moveLists, groups } = await createStoredList(rows);
    await expect(moveLists.readPage(roomRef, 1)).rejects.toThrow();
    await expect(groups.readRetirementEntries(roomRef)).rejects.toMatchObject({ code: 'group-state-repository-invariant-corruption' });
});
