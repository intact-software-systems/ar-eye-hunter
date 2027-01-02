import { ROOM_MOVES_NAMESPACE } from '@shared-server/rallar-system/room-move-lists/room-move-list-storage.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRoomMoveListFixture, MOVE_LIST_ROOM, type RoomMoveListFixture } from './room-move-list-fixture.ts';

/** Two rolls of these are never equal by chance. */
const ROLL = { dice: 20, sides: 100 };
const ASKED = { action: 'append', listId: 'list-1', expectedNumber: 1, value: 'go', roll: ROLL } as const;

let room: RoomMoveListFixture;
beforeEach(async () => {
    room = await createRoomMoveListFixture({ ada: 'owner', ben: 'member' });
    await room.open('ada');
});
afterEach(async () => {
    vi.restoreAllMocks();
    await room.storage.close();
});

async function readMoves(): Promise<readonly RoomMoveList.Move[]> {
    return (await room.moveLists.readPage(MOVE_LIST_ROOM, 1)).moves;
}

/** Runs `change` between a command's read and its write, in its first attempt only. Returns how often the list was read. */
function changeAfterFirstRead(change: () => Promise<void>): () => number {
    const findList = room.moveLists.findList.bind(room.moveLists);
    let attempts = 0;
    vi.spyOn(room.moveLists, 'findList').mockImplementation(async (roomRef) => {
        const list = await findList(roomRef);
        attempts += 1;
        if (attempts === 1) {
            await change();
        }
        return list;
    });
    return () => attempts;
}

function getRolled(outcome: RoomMoveListChange.Outcome): readonly number[] {
    if (outcome.status !== 'appended' || outcome.move.rolled === undefined) {
        throw new Error('The move carries no roll');
    }
    return outcome.move.rolled;
}

describe('a roll in a room move list', () => {
    it('is drawn by the server and shown to everyone with the move', async () => {
        const outcome = await room.run(room.command('ada', ASKED));
        const rolled = getRolled(outcome);
        expect(rolled).toHaveLength(ROLL.dice);
        expect(rolled.every((value) => Number.isInteger(value) && value >= 1 && value <= ROLL.sides)).toBe(true);
        expect(room.draws).toHaveLength(ROLL.dice);
        const move = { number: 1, seat: 1, acceptedAtEpochMs: expect.any(Number), value: 'go', roll: ROLL, rolled };
        expect(outcome).toEqual({ status: 'appended', move });
        expect(await readMoves()).toEqual([move]);
    });

    it('is drawn once, also when its write was lost and its answer is asked for again', async () => {
        const readAttempts = changeAfterFirstRead(async () => {
            await room.groups.putGroup({ ...(await room.groups.findGroup(MOVE_LIST_ROOM))!, displayName: 'changed meanwhile' });
        });
        const command = room.command('ada', ASKED);
        const admission = await room.admit(command);
        const [stored] = await room.storage.sql<
            { row: string; }[]
        >`select row_to_json(s)::text as row from resource_inbox s where ri_resource_id = ${command.requestId}`;
        const first = await room.run(command);
        expect(readAttempts()).toBe(2);
        expect(stored.row.replaceAll('\\', '')).toContain(`"rolled":${JSON.stringify(getRolled(first))}`);
        expect(await room.readOutcome(admission)).toEqual(first);
        expect(await room.run({ ...command, sessionId: 'ada-after-login' })).toEqual(first);
        expect(room.draws).toHaveLength(ROLL.dice);
        expect(await readMoves()).toHaveLength(1);
    });

    it('shows nothing of itself when the move is refused, and a retry of the refused request draws nothing', async () => {
        const lost = room.command('ada', ASKED);
        changeAfterFirstRead(async () => {
            vi.restoreAllMocks();
            await room.append('ben', 1, 'first');
        });
        const refusal = { status: 'refused', code: 'number-conflict' };
        expect(await room.run(lost)).toEqual(refusal);
        expect(room.draws).toHaveLength(ROLL.dice);
        const rows = await room.storage.sql<{ row: string; }[]>`
            select row_to_json(s)::text as row from runtime_state_store s
            union all select row_to_json(s)::text from resource_inbox_results s
            union all select row_to_json(s)::text from resource_inbox s where ri_type_id <> 'APP_INBOX'`;
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.map(({ row }) => row).join('\n')).not.toContain('rolled');

        expect(await room.run(lost)).toEqual(refusal);
        expect(room.draws).toHaveLength(ROLL.dice);
        expect(await readMoves()).toHaveLength(1);
    });

    it('of a new request after a refusal is another one, which the refused player could not know', async () => {
        expect(await room.run(room.command('ada', { ...ASKED, expectedNumber: 2 }))).toEqual({ status: 'refused', code: 'number-conflict' });
        const unseen = room.draws.splice(0);
        const rolled = getRolled(await room.run(room.command('ada', ASKED)));
        expect(room.draws).toHaveLength(ROLL.dice);
        expect(room.draws).not.toEqual(unseen);
        expect(rolled).toEqual(room.draws.map((draw) => Math.floor(draw * 2 ** 32) % ROLL.sides + 1));
    });

    it('cannot be replaced by asking again for the same number', async () => {
        const first = getRolled(await room.run(room.command('ada', ASKED)));
        expect(await room.run(room.command('ada', ASKED))).toEqual({ status: 'refused', code: 'number-conflict' });
        expect((await readMoves()).map(({ rolled }) => rolled)).toEqual([first]);
        expect(await room.runtime.findAllEntries(ROOM_MOVES_NAMESPACE)).toHaveLength(1);
    });

    it('belongs to what was asked first: the same request id with another move or other dice is refused', async () => {
        const command = room.command('ada', ASKED);
        const first = await room.run(command);
        for (const change of [{ ...ASKED, value: 'stay' }, { ...ASKED, roll: { dice: 1, sides: 6 } }]) {
            await expect(room.run({ ...command, change })).rejects.toThrow(/refused at admission/);
        }
        expect(await room.run(command)).toEqual(first);
    });
});
