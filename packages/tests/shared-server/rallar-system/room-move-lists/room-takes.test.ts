import { ROOM_MOVES_NAMESPACE, ROOM_SHARES_NAMESPACE } from '@shared-server/rallar-system/room-move-lists/room-move-list-storage.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRoomMoveListFixture, MOVE_LIST_ROOM, type RoomMoveListFixture } from './room-move-list-fixture.ts';

/** No other text of a command, row or message contains one of these. */
const VALUES = Array.from({ length: 9 }, (_, index) => `text-${String.fromCharCode(97 + index)}`);
/** Two seats get two each, so the pile has five. */
const DEAL = { values: VALUES, handSize: 2, pass: null };

let room: RoomMoveListFixture;
beforeEach(async () => {
    room = await createRoomMoveListFixture({ ada: 'owner', ben: 'member' });
    await room.open('ada');
    await room.deal('ada', 1, DEAL);
});
afterEach(async () => {
    vi.restoreAllMocks();
    await room.storage.close();
});

async function readShare(principalId: string): Promise<readonly string[]> {
    return (await room.moveLists.readOwnShare(MOVE_LIST_ROOM, 1, principalId)).right!.values;
}

async function readMoves(): Promise<readonly RoomMoveList.Move[]> {
    return (await room.moveLists.readPage(MOVE_LIST_ROOM, 1)).moves;
}

/** Changes the room between a command's read and its write, in its first attempt only, so that write is lost. */
function loseFirstWrite(change: () => Promise<void>): void {
    const findListWithShares = room.moveLists.findListWithShares.bind(room.moveLists);
    vi.spyOn(room.moveLists, 'findListWithShares').mockImplementationOnce(async (roomRef, deal) => {
        const read = await findListWithShares(roomRef, deal);
        await change();
        return read;
    });
}

describe('taking from a pile in a room move list', () => {
    it('gives every value to one seat, and each seat sees only its own', async () => {
        const dealt = await readShare('ben');
        expect(dealt).toHaveLength(2);
        const outcome = await room.take('ben', 2, { deal: 1, count: 3 });
        const move = { number: 2, seat: 2, acceptedAtEpochMs: expect.any(Number), value: 'take', take: { deal: 1, count: 3 } };
        expect(outcome).toStrictEqual({ status: 'appended', move });
        await room.take('ada', 3, { deal: 1, count: 2 });
        const [ada, ben] = [await readShare('ada'), await readShare('ben')];
        expect([ada.length, ben.length]).toEqual([4, 5]);
        expect(ben.slice(0, 2)).toEqual(dealt);
        expect([...ada, ...ben].sort()).toEqual(VALUES);
        expect(await room.take('ada', 4, { deal: 1, count: 1 })).toEqual({ status: 'refused', code: 'pile-empty' });
        expect(await readMoves()).toHaveLength(3);
    });

    it('happens once, also when its write was lost and its answer is asked for again', async () => {
        loseFirstWrite(async () => {
            await room.groups.putGroup({ ...(await room.groups.findGroup(MOVE_LIST_ROOM))!, displayName: 'changed meanwhile' });
        });
        const command = room.command('ada', { action: 'append', listId: 'list-1', expectedNumber: 2, value: 'x', take: { deal: 1, count: 2 } });
        const first = await room.run(command);
        const held = await readShare('ada');
        expect(first).toMatchObject({ status: 'appended', move: { number: 2 } });
        expect(held).toHaveLength(4);
        expect(await room.run({ ...command, sessionId: 'ada-after-login' })).toEqual(first);
        expect(await readShare('ada')).toEqual(held);
        expect(await readMoves()).toHaveLength(2);
    });

    it('gives the pile to one of two takes that were asked for the same place', async () => {
        const take = { action: 'append', listId: 'list-1', expectedNumber: 2, value: 'x', take: { deal: 1, count: 5 } } as const;
        const admissions = [await room.admit(room.command('ada', take)), await room.admit(room.command('ben', take))];
        await Promise.all([room.deliver(), room.deliver()]);
        await room.deliver();
        await room.deliver();
        const outcomes = await Promise.all(admissions.map((admission) => room.readOutcome(admission)));
        expect(outcomes.map(({ status }) => status).sort()).toEqual(['appended', 'refused']);
        expect([...await readShare('ada'), ...await readShare('ben')].sort()).toEqual(VALUES);
    });

    it('is told to others without a value, also when it is refused', async () => {
        const outcomes = [
            await room.take('ben', 2, { deal: 1, count: 2 }),
            await room.take('ben', 3, { deal: 1, count: 4 }),
            await room.take('ben', 3, { deal: 2, count: 1 })
        ];
        expect(outcomes.slice(1)).toEqual([{ status: 'refused', code: 'pile-empty' }, { status: 'refused', code: 'deal-unavailable' }]);
        const rows = await room.storage.sql<{ row: string; }[]>`
            select row_to_json(s)::text as row from runtime_state_store s
            union all select row_to_json(s)::text from resource_inbox_results s
            union all select row_to_json(s)::text from resource_inbox s where ri_type_id <> 'APP_INBOX'`;
        const shown = [JSON.stringify(outcomes), ...rows.map(({ row }) => row).filter((row) => !row.includes(ROOM_SHARES_NAMESPACE))];
        for (const text of shown) {
            expect(text.replaceAll('\\', '').replaceAll(JSON.stringify(VALUES), '')).not.toContain('text-');
        }
    });
});

describe('a take whose list ends before its write', () => {
    it.each([
        { change: 'another list replaced it', code: 'list-unavailable', end: async () => void await room.open('ada', 'list-2') },
        { change: 'the room was deleted', code: 'not-present-player', end: async () => void await room.retire() }
    ])('leaves no share when $change', async ({ code, end }) => {
        await room.report('ada', 1, 'broken off');
        loseFirstWrite(end);
        expect(await room.take('ben', 2, { deal: 1, count: 1 })).toEqual({ status: 'refused', code });
        expect(await room.runtime.findAllEntries(ROOM_SHARES_NAMESPACE)).toEqual([]);
    });
});

/** Rewrites the stored deal and its shares to what the server stored before a deal had a hand size and a pile. */
async function storeDealOfAnEarlierVersion(): Promise<void> {
    const [move] = await room.runtime.findAllEntries(ROOM_MOVES_NAMESPACE);
    const [shares] = await room.runtime.findAllEntries(ROOM_SHARES_NAMESPACE);
    const storedMove = JSON.parse(move.value);
    delete storedMove.move.dealt.handSize;
    const storedShares = JSON.parse(shares.value);
    delete storedShares.pile;
    await room.runtime.upsert({ ...move, namespace: ROOM_MOVES_NAMESPACE, value: JSON.stringify(storedMove) });
    await room.runtime.upsert({ ...shares, namespace: ROOM_SHARES_NAMESPACE, value: JSON.stringify(storedShares) });
}

describe('a room whose list holds a deal of an earlier version', () => {
    beforeEach(storeDealOfAnEarlierVersion);

    it('cannot show that list, and opens another once it has a report', async () => {
        await expect(readMoves()).rejects.toThrow();
        expect(await room.open('ben', 'list-2')).toEqual({ status: 'refused', code: 'list-in-use' });
        expect(await room.report('ada', 1, 'broken off')).toMatchObject({ status: 'reported' });
        expect(await room.open('ben', 'list-2')).toMatchObject({ status: 'opened', list: { listId: 'list-2', lastNumber: 0 } });
        expect(await readMoves()).toEqual([]);
        expect(await room.runtime.findAllEntries(ROOM_SHARES_NAMESPACE)).toEqual([]);
    });

    it('is deleted with that list', async () => {
        await room.retire();
        expect(await room.runtime.findAllEntries(ROOM_MOVES_NAMESPACE)).toEqual([]);
        expect(await room.runtime.findAllEntries(ROOM_SHARES_NAMESPACE)).toEqual([]);
    });
});
