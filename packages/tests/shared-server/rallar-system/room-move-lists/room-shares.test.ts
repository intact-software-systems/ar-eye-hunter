import type { RoomMoveListRepository } from '@shared-server/rallar-system/room-move-lists/room-move-list-repository.ts';
import { ROOM_MOVES_NAMESPACE, ROOM_SHARES_NAMESPACE } from '@shared-server/rallar-system/room-move-lists/room-move-list-storage.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { ROOM_MOVE_LIST_LIMITS, type RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import type { RoomShare } from '@shared/api/room-move-lists/room-shares.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PLAYERS_ROOM } from '../room-players/room-players-fixture.ts';
import { createRoomMoveListFixture, type RoomMoveListFixture } from './room-move-list-fixture.ts';

const PLAYERS = ['ada', 'ben', 'cy', 'dot'];
/** No other text of a command, row or message contains one of these. */
const VALUES = Array.from({ length: 12 }, (_, index) => `text-${String.fromCharCode(97 + index)}`);
const DEAL = { values: VALUES, pass: { count: 1, offset: 1 } };

let room: RoomMoveListFixture;
beforeEach(async () => {
    room = await createRoomMoveListFixture({ ada: 'owner', ben: 'member', cy: 'member', dot: 'member', eve: 'spectator' });
    await room.open('ada');
});
afterEach(async () => {
    vi.restoreAllMocks();
    await room.storage.close();
});

function refused(code: string) {
    return { status: 'refused', code };
}

async function readShare(principalId: string, deal = 1): Promise<RoomShare> {
    const { right, left } = await room.moveLists.readOwnShare(PLAYERS_ROOM, deal, principalId);
    if (right === undefined) {
        throw new Error(left);
    }
    return right;
}

async function readShares(): Promise<readonly (readonly string[])[]> {
    return await Promise.all(PLAYERS.map(async (player) => (await readShare(player)).values));
}

async function readMoves(): Promise<readonly RoomMoveList.Move[]> {
    return (await room.moveLists.readPage(PLAYERS_ROOM, 1)).moves;
}

/** Every row the database holds, except a player's own stored command and the shares. */
async function readRowsForEveryone(): Promise<string> {
    const [runtime, results, outbox] = await Promise.all([
        room.storage.sql<{ row: string; }[]>`select row_to_json(s)::text as row from runtime_state_store s`,
        room.storage.sql<{ row: string; }[]>`select row_to_json(s)::text as row from resource_inbox_results s`,
        room.storage.sql<{ row: string; }[]>`select row_to_json(s)::text as row from resource_inbox s where ri_type_id <> 'APP_INBOX'`
    ]);
    const shown = [...runtime, ...results, ...outbox].map(({ row }) => row).filter((row) => !row.includes(ROOM_SHARES_NAMESPACE));
    expect([runtime.length, results.length, outbox.length].every((count) => count > 0)).toBe(true);
    return shown.join('\n');
}

describe('dealing in a room move list', () => {
    it('gives each seat as many values as the others and keeps who got which in one row of its own', async () => {
        const dealt = await room.deal('ben', 1, DEAL);
        const move = { number: 1, seat: 2, acceptedAtEpochMs: expect.any(Number), value: null, dealt: DEAL };
        expect(dealt).toEqual({ status: 'appended', move });
        expect(await readMoves()).toEqual([move]);

        const shares = await readShares();
        expect(shares.map((share) => share.length)).toEqual([3, 3, 3, 3]);
        expect([...shares.flat()].sort()).toEqual(VALUES);
        expect(await room.runtime.findAllEntries(ROOM_SHARES_NAMESPACE)).toHaveLength(1);
    });

    it('shuffles a deal once, also when its write was lost and its answer is asked for again', async () => {
        const findList = room.moveLists.findList.bind(room.moveLists);
        let attempts = 0;
        vi.spyOn(room.moveLists, 'findList').mockImplementation(async (roomRef) => {
            const list = await findList(roomRef);
            attempts += 1;
            if (attempts === 1) {
                await room.groups.putGroup({ ...(await room.groups.findGroup(PLAYERS_ROOM))!, displayName: 'changed meanwhile' });
            }
            return list;
        });
        const command = room.command('ada', { action: 'deal', listId: 'list-1', expectedNumber: 1, ...DEAL });
        const first = await room.change(command);
        const shares = await readShares();
        expect(first).toMatchObject({ status: 'appended' });
        expect(attempts).toBe(2);
        expect(room.draws).toHaveLength(VALUES.length - 1);

        expect(await room.change({ ...command, sessionId: 'ada-after-login' })).toEqual(first);
        expect(room.draws).toHaveLength(VALUES.length - 1);
        expect(await readShares()).toEqual(shares);
        expect(await readMoves()).toHaveLength(1);
    });

    it('treats the request id of another player as a request of its own', async () => {
        const command = room.command('ada', { action: 'deal', listId: 'list-1', expectedNumber: 1, ...DEAL });
        await room.change(command);
        expect(await room.change({ ...command, principalId: 'ben', sessionId: 'ben' })).toEqual(refused('number-conflict'));
    });
});

describe('passing in a room move list', () => {
    it('counts four passes that were all read before any of them was written', async () => {
        await room.deal('ada', 1, DEAL);
        const before = await readShares();
        const allRead = Promise.withResolvers<void>();
        const findListWithShares = room.moveLists.findListWithShares.bind(room.moveLists);
        let reads = 0;
        vi.spyOn(room.moveLists, 'findListWithShares').mockImplementation(async (roomRef, deal) => {
            const read = await findListWithShares(roomRef, deal);
            reads += 1;
            if (reads === PLAYERS.length) {
                allRead.resolve();
            }
            await allRead.promise;
            return read;
        });
        const admissions = [];
        for (const [index, player] of PLAYERS.entries()) {
            admissions.push(
                await room.admit(room.service.change, room.command(player, { action: 'pass', listId: 'list-1', deal: 1, values: [before[index][0]] }))
            );
        }
        await Promise.all(PLAYERS.map(() => room.deliver()));
        const outcomes = Promise.all(admissions.map((admission) => room.readOutcome(admission)));
        while ((await readMoves()).length < 1 + PLAYERS.length) {
            await room.deliver();
        }

        // One of four wins each round, so the others read again.
        expect(reads).toBeGreaterThan(PLAYERS.length);
        expect((await outcomes).map(({ status }) => status)).toEqual(Array(4).fill('appended'));
        expect((await readMoves()).slice(1).map(({ seat, passed }) => [seat, passed]).sort()).toEqual([1, 2, 3, 4].map((seat) => [seat, { deal: 1 }]));
        expect(await readShares()).toEqual(before.map((share, index) => [share[1], share[2], before[(index + 3) % 4][0]]));
    });

    it('takes a move with a proof by the share after the passing', async () => {
        await room.deal('ada', 1, DEAL);
        const before = await readShares();
        for (const [index, player] of PLAYERS.entries()) {
            await room.pass(player, 1, [before[index][0]]);
        }
        const prove = (holds: readonly string[], lacks: readonly string[]) =>
            room.change(room.command('ben', { action: 'append', listId: 'list-1', expectedNumber: 6, value: 'x', proof: { deal: 1, holds, lacks } }));
        expect(await prove([before[1][0]], [])).toEqual(refused('values-not-held'));
        expect(await prove([], [before[0][0]])).toEqual(refused('values-held'));
        const proof = { deal: 1, holds: [before[0][0]], lacks: [before[1][0]] };
        expect(await prove(proof.holds, proof.lacks)).toMatchObject({ status: 'appended', move: { number: 6, seat: 2, proof } });
        expect((await readMoves())[5].proof).toEqual(proof);
    });
});

describe('what others learn of a share', () => {
    it('is only the deal as it was asked and who has passed', async () => {
        const logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level));
        const outcomes = [await room.deal('ada', 1, DEAL)];
        const held = await readShares();
        for (const [index, player] of PLAYERS.slice(0, 3).entries()) {
            outcomes.push(await room.pass(player, 1, [held[index][0]]));
        }
        outcomes.push(await room.pass('dot', 1, [held[0][0]]), await room.pass('ada', 1, [held[0][1]]));
        expect(outcomes.slice(4)).toEqual([refused('values-not-held'), refused('pass-closed')]);

        const asked = JSON.stringify(VALUES);
        const shown = [JSON.stringify(outcomes), JSON.stringify(await readMoves()), await readRowsForEveryone()]
            .map((text) => text.replaceAll('\\', '').replaceAll(asked, ''));
        for (const text of [...shown, JSON.stringify(logged.map(({ mock }) => mock.calls))]) {
            expect(text).not.toContain('text-');
        }
        expect(shown[2]).toContain('room-move-list');
    });

    it('is nothing when the stored shares cannot be read', async () => {
        await room.deal('ada', 1, DEAL);
        const logged = (['warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
        const [stored] = await room.runtime.findAllEntries(ROOM_SHARES_NAMESPACE);
        const shares = JSON.parse(stored.value);
        for (const broken of [{ ...shares, dealt: [VALUES] }, { ...shares, dealt: shares.dealt.map(() => ['text-a', 'text-a']) }, { ...shares, deal: 2 }]) {
            await room.runtime.upsert({
                namespace: ROOM_SHARES_NAMESPACE,
                key: stored.key,
                value: JSON.stringify(broken),
                expireAtTimestamp: stored.expireAtTimestamp
            });
            const failures = await Promise.all([
                readShare('ada').catch(String),
                room.pass('ada', 1, ['text-a']).catch(String),
                room.groups.readRetirementEntries(PLAYERS_ROOM).catch(String)
            ]);
            expect(failures).toEqual(Array(3).fill(expect.any(String)));
            expect(JSON.stringify([failures, logged.map(({ mock }) => mock.calls.map((call) => call.map(String)))])).not.toContain('text-');
        }
    });
});

describe('reading a share', () => {
    it('answers the player of a seat with its own share and what it passed', async () => {
        await room.deal('ada', 1, DEAL);
        const [first] = (await readShare('cy')).values;
        await room.pass('cy', 1, [first]);
        expect(await readShare('cy')).toEqual({ deal: 1, values: expect.arrayContaining([first]), passed: [first] });
    });

    it('answers nobody without a seat, and no seat about a move that is no deal', async () => {
        await room.deal('ada', 1, DEAL);
        await room.append('ada', 2);
        for (const person of ['eve', 'mallory']) {
            await expect(readShare(person)).rejects.toThrow('not-seated');
        }
        await expect(readShare('ada', 2)).rejects.toThrow('deal-unavailable');
        await expect(readShare('ada', 3)).rejects.toThrow('deal-unavailable');
    });
});

describe('the rows of a deal', () => {
    /** Runs `change` between the last read of a deal or a pass and its write, once. */
    function changeAfterRead(method: 'findList' | 'findListWithShares', change: () => Promise<RoomMoveListChange.Outcome | void>): void {
        const read = room.moveLists[method].bind(room.moveLists) as RoomMoveListRepository['findListWithShares'];
        vi.spyOn(room.moveLists, method).mockImplementationOnce(async (...asked: Parameters<typeof read>) => {
            const found = await read(...asked);
            await change();
            return found as never;
        });
    }

    describe.each([
        { change: 'a deal', method: 'findList' as const, run: () => room.deal('ben', 2, DEAL) },
        { change: 'a pass', method: 'findListWithShares' as const, run: (held: string) => room.pass('ada', 1, [held]) }
    ])('of a list that ends before the write of $change', ({ method, run }) => {
        let held: string;
        beforeEach(async () => {
            await room.deal('ada', 1, DEAL);
            [held] = (await readShare('ada')).values;
        });

        it('go when another list replaced it', async () => {
            await room.report('ada', 1, { winner: 1 });
            changeAfterRead(method, () => room.change(room.command('ada', { action: 'open', listId: 'list-2', rulesId: 'rules@1' })));
            expect(await run(held)).toEqual(refused('list-unavailable'));
            expect(await room.runtime.findAllEntries(ROOM_SHARES_NAMESPACE)).toEqual([]);
            expect((await room.moveLists.readPage(PLAYERS_ROOM, 1)).list).toMatchObject({ listId: 'list-2', lastNumber: 0 });
        });

        it('go when the room was deleted', async () => {
            changeAfterRead(method, () => room.deleteRoom());
            expect(await run(held)).toEqual(refused('not-present-player'));
            expect(await room.runtime.findAllEntries(ROOM_SHARES_NAMESPACE)).toEqual([]);
        });
    });

    it('go with the list they belong to', async () => {
        await room.deal('ada', 1, DEAL);
        await room.deal('ada', 2, DEAL);
        await room.report('ada', 2, { winner: 1 });
        await room.change(room.command('ada', { action: 'open', listId: 'list-2', rulesId: 'rules@1' }));
        expect(await room.runtime.findAllEntries(ROOM_SHARES_NAMESPACE)).toEqual([]);
        expect(await room.runtime.findAllEntries(ROOM_MOVES_NAMESPACE)).toEqual([]);
        await expect(readShare('ada')).rejects.toThrow('deal-unavailable');
    });

    it('go with the room', async () => {
        await room.deal('ada', 1, DEAL);
        await room.deleteRoom();
        expect(await room.runtime.findAllEntries(ROOM_SHARES_NAMESPACE)).toEqual([]);
    });

    it('do not exist for a deal that its list refused', async () => {
        const tooLarge = { ...DEAL, values: VALUES.map((value) => value.padEnd(ROOM_MOVE_LIST_LIMITS.moveBytes / 10, 'x')) };
        expect(await room.deal('ada', 1, tooLarge)).toEqual(refused('move-too-large'));
        expect(await room.runtime.findAllEntries(ROOM_SHARES_NAMESPACE)).toEqual([]);
    });
});
