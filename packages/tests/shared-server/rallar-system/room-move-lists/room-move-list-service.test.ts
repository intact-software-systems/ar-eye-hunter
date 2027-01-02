import { ROOM_MOVES_NAMESPACE } from '@shared-server/rallar-system/room-move-lists/room-move-list-storage.ts';
import { ROOM_MOVE_LIST_LIMITS } from '@shared/api/room-move-lists/room-move-list.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { COURT_MATCH_ID } from '../../../shared/to-court-room-snapshot.ts';
import { PLAYERS_ROOM } from '../room-players/room-players-fixture.ts';
import { createRoomMoveListFixture, type RoomMoveListFixture } from './room-move-list-fixture.ts';

let room: RoomMoveListFixture;
beforeEach(async () => {
    room = await createRoomMoveListFixture({ ada: 'owner', ben: 'member', eve: 'spectator' });
});
afterEach(async () => await room.storage.close());

function refused(code: string) {
    return { status: 'refused', code };
}

async function readPage(from = 1) {
    return await room.moveLists.readPage(PLAYERS_ROOM, from);
}

describe('opening a room move list', () => {
    it('seats the present players in join order and leaves spectators and absent players out', async () => {
        const opened = await room.open('ben');
        expect(opened).toMatchObject({
            status: 'opened',
            list: {
                listId: 'list-1',
                rulesId: 'rules@1',
                lastNumber: 0,
                result: null,
                seats: [{ seat: 1, principalId: 'ada' }, { seat: 2, principalId: 'ben' }]
            }
        });
        expect(await readPage()).toEqual({ list: 'list' in opened && opened.list, moves: [] });
    });

    it('does not seat a member without a live session', async () => {
        await room.setPresent('ada', false);
        expect(await room.open('ben')).toMatchObject({ list: { seats: [{ seat: 1, principalId: 'ben' }] } });
    });

    it('returns the same list for the same id and rules, and refuses other rules for that id', async () => {
        const first = await room.open('ada');
        await room.append('ada', 1);
        const again = await room.open('ben');
        expect(again).toMatchObject({ status: 'opened', list: { lastNumber: 1 } });
        expect('list' in again && again.list.openedAtEpochMs).toBe('list' in first && first.list.openedAtEpochMs);
        expect(await room.open('ben', 'list-1', 'rules@2')).toEqual(refused('rules-differ'));
    });

    it('refuses a spectator, a stranger and a session that belongs to somebody else', async () => {
        expect(await room.open('eve')).toEqual(refused('not-present-player'));
        expect(await room.open('mallory')).toEqual(refused('not-present-player'));
        const borrowed = { ...room.command('ada', { action: 'open', listId: 'list-1', rulesId: 'rules@1' }), sessionId: 'ben' };
        expect(await room.change(borrowed)).toEqual(refused('not-present-player'));
        expect(await readPage()).toEqual({ list: null, moves: [] });
    });

    it('keeps a list without a result while one of its seats is present, then lets a new id replace it', async () => {
        await room.open('ada');
        await room.append('ada', 1);
        await room.append('ben', 2);
        expect(await room.open('ben', 'list-2')).toEqual(refused('list-in-use'));
        await room.report('ada', 2, { winner: 1 });

        expect(await room.open('ben', 'list-2')).toMatchObject({ status: 'opened', list: { listId: 'list-2', lastNumber: 0 } });
        expect((await readPage()).moves).toEqual([]);
        expect(await room.runtime.findAllEntries(ROOM_MOVES_NAMESPACE)).toEqual([]);
        expect(await room.append('ada', 3)).toEqual(refused('list-unavailable'));
    });

    it('lets a new id replace a list whose seats are all gone', async () => {
        await room.setPresent('ben', false);
        await room.open('ada');
        await room.setPresent('ben', true);
        await room.setPresent('ada', false);
        expect(await room.open('ben', 'list-2')).toMatchObject({ status: 'opened', list: { seats: [{ principalId: 'ben' }] } });
    });
});

describe('appending to a room move list', () => {
    it('gives every accepted move the next number, the seat and the server time', async () => {
        await room.open('ada');
        const before = Date.now();
        expect(await room.append('ben', 1, ['any', { json: true }])).toMatchObject({ status: 'appended', move: { number: 1, seat: 2 } });
        await room.append('ben', 2, null);
        const { list, moves } = await readPage();
        expect(list?.lastNumber).toBe(2);
        expect(moves).toEqual([
            { number: 1, seat: 2, value: ['any', { json: true }], acceptedAtEpochMs: expect.any(Number) },
            { number: 2, seat: 2, value: null, acceptedAtEpochMs: expect.any(Number) }
        ]);
        expect(moves[0].acceptedAtEpochMs).toBeGreaterThanOrEqual(before);
        expect((await readPage(2)).moves.map((move) => move.number)).toEqual([2]);
    });

    it('answers a stale or skipped number with a conflict that names nothing else', async () => {
        await room.open('ada');
        await room.append('ada', 1);
        expect(await room.append('ben', 1)).toEqual(refused('number-conflict'));
        expect(await room.append('ben', 3)).toEqual(refused('number-conflict'));
        expect((await readPage()).moves).toHaveLength(1);
    });

    it('answers a retried request with its first receipt, also from a new session, and stores one move', async () => {
        await room.open('ada');
        const command = room.command('ada', { action: 'append', listId: 'list-1', expectedNumber: 1, value: 'a' });
        const first = await room.change(command);
        await room.append('ben', 2);
        expect(await room.change(command)).toEqual(first);
        expect(await room.change({ ...command, sessionId: 'ada-after-login' })).toEqual(first);
        expect((await readPage()).moves).toHaveLength(2);
        await expect(room.change({ ...command, change: { ...command.change, value: 'b' } }))
            .rejects.toThrow('app-inbox-idempotency-conflict');
    });

    it('refuses a player who arrived after the seats were fixed, one who left and one whose session ended', async () => {
        await room.setPresent('ben', false);
        await room.open('ada');
        await room.setPresent('ben', true);
        expect(await room.append('ben', 1)).toEqual(refused('not-seated'));
        await room.setPresent('ada', false);
        expect(await room.append('ada', 1)).toEqual(refused('not-present-player'));
        await room.leave('ben');
        expect(await room.append('ben', 1)).toEqual(refused('not-present-player'));
    });

    it('bounds one move by its encoded size', async () => {
        await room.open('ada');
        const largest = 'x'.repeat(ROOM_MOVE_LIST_LIMITS.moveBytes - 2);
        expect(await room.append('ada', 1, largest)).toMatchObject({ status: 'appended' });
        expect(await room.append('ada', 2, `${largest}x`)).toEqual(refused('move-too-large'));
        expect(await room.append('ada', 2, `${largest.slice(1)}é`)).toEqual(refused('move-too-large'));
    });

    it('reads the same rows for a late move as for an early one', async () => {
        await room.open('ada');
        const read = vi.spyOn(room.runtime, 'readRuntimeStateBatch');
        const countRows = async () => {
            const selections = await Promise.all(read.mock.results.map((result) => result.value));
            read.mockClear();
            return selections.flat().reduce((rows, { entries }) => rows + entries.length, 0);
        };
        await room.append('ada', 1);
        const early = await countRows();
        for (let number = 2; number < 30; number++) {
            await room.append(number % 2 ? 'ada' : 'ben', number);
        }
        await countRows();
        await room.append('ben', 30);
        expect(await countRows()).toBe(early);
    });
});

describe('reporting a result', () => {
    beforeEach(async () => {
        await room.open('ada');
        await room.append('ada', 1);
    });

    it('is unconfirmed until every seat reports equal JSON, then agreed and final', async () => {
        expect(await room.report('ada', 1, { winner: 1, points: [2, 0] })).toMatchObject({
            result: { status: 'unconfirmed', trust: 'player-reported', lastNumber: 1, reports: [{ seat: 1 }] }
        });
        expect(await room.report('ben', 1, { points: [2, 0], winner: 1 })).toMatchObject({
            status: 'reported',
            result: { status: 'agreed', trust: 'player-agreed', lastNumber: 1 }
        });
        expect(await room.append('ben', 2)).toEqual(refused('result-final'));
        expect((await readPage()).list?.result?.status).toBe('agreed');
    });

    it('stays unconfirmed by the one report of a player whose opponent left after the opening', async () => {
        await room.leave('ben');
        expect(await room.report('ada', 1, { winner: 1 })).toMatchObject({
            result: { status: 'unconfirmed', trust: 'player-reported', reports: [{ seat: 1 }] }
        });
    });

    it('is disputed when two reports differ, and no seat changes its report for the same move', async () => {
        await room.report('ada', 1, { winner: 1 });
        expect(await room.report('ben', 1, { winner: 2 })).toMatchObject({ result: { status: 'disputed', trust: 'player-reported' } });
        expect(await room.report('ben', 1, { winner: 1 })).toEqual(refused('already-reported'));
        expect(await room.report('ben', 1, { winner: 2 })).toMatchObject({ result: { status: 'disputed' } });
    });

    it('drops earlier reports when the list grows, so every seat reports again', async () => {
        await room.report('ada', 1, { winner: 1 });
        expect(await room.append('ben', 2)).toMatchObject({ status: 'appended' });
        expect((await readPage()).list?.result).toBeNull();
        expect(await room.report('ada', 1, { winner: 1 })).toEqual(refused('number-conflict'));
        expect(await room.report('ada', 2, { winner: 2 })).toMatchObject({ result: { status: 'unconfirmed', lastNumber: 2 } });
    });

    it('refuses a spectator, another list and an oversized result', async () => {
        expect(await room.report('eve', 1, {})).toEqual(refused('not-present-player'));
        const other = room.command('ada', { action: 'report', listId: 'list-9', lastNumber: 1, value: {} });
        expect(await room.change(other)).toEqual(refused('list-unavailable'));
        expect(await room.report('ada', 1, 'x'.repeat(ROOM_MOVE_LIST_LIMITS.resultBytes))).toEqual(refused('result-too-large'));
    });
});

describe('the move list of an event’s court room', () => {
    it('belongs to the court’s match and starts with every player present, and no other list replaces it', async () => {
        await room.storage.close();
        room = await createRoomMoveListFixture({ ada: 'owner', ben: 'member' });
        await room.seedCourt();
        expect(await room.open('ada', 'another-match')).toEqual(refused('another-match'));
        await room.setPresent('ben', false);
        expect(await room.open('ada', COURT_MATCH_ID)).toEqual(refused('players-missing'));
        expect(await readPage()).toEqual({ list: null, moves: [] });

        await room.setPresent('ben', true);
        expect(await room.open('ada', COURT_MATCH_ID)).toMatchObject({ status: 'opened', list: { seats: [{ principalId: 'ada' }, { principalId: 'ben' }] } });
        for (const player of ['ada', 'ben']) {
            await room.change(room.command(player, { action: 'report', listId: COURT_MATCH_ID, lastNumber: 0, value: 'a draw' }));
        }
        expect(await room.open('ben', 'another-match')).toEqual(refused('another-match'));
        expect((await readPage()).list).toMatchObject({ listId: COURT_MATCH_ID, result: { status: 'agreed' } });
    });
});
