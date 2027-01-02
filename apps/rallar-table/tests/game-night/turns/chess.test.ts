import * as Shogi from 'tsshogi';
import {
    afterEach,
    assert,
    expect,
    it,
    vi
} from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { chessFinishes } from '../../../fixtures/chess-finishes.ts';
import { chessGames } from '../../../fixtures/event-games.ts';
import { computeRoundAction } from '../../../server/compute-round-action.ts';
import { createRoundMatch } from '../../../server/round-match.ts';
import { chess } from '../../../src/chess/chess.ts';
import * as ChessPlayer from '../../../src/chess/choose-turn.ts';
import * as ShogiPlayer from '../../../src/shogi/choose-turn.ts';
import { shogi, toPosition } from '../../../src/shogi/shogi.ts';
import {
    createMatch,
    type TableRules,
    type TurnState
} from '../../../src/table-match.ts';
import * as XiangqiPlayer from '../../../src/xiangqi/choose-turn.ts';
import { xiangqi } from '../../../src/xiangqi/xiangqi.ts';
import { openTable } from '../round-table.ts';

afterEach(() => {
    vi.useRealTimers();
});

const names = Object.fromEntries(chessGames);
const senteCamp = '4K4/SSSSGGGG1/LL7/9/9/9/9/9/4k4 b 2RB3P 1';
const rejectedOpenings = {
    chess: ['f2f3', 'f3+'],
    shogi: ['7g7f+', 'K*5e', 'declare'],
    xiangqi: ['b2b7', 'b2e2+']
};

it.each(chessFinishes)('$game renews only complete turns, preserves the clock on reconnect and credits mate', async ({ game, actions, winner, reason }) => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const table = await openTable(game);
    table.event.title = names[game] + ' (30s) · Alex';
    expect(await (await table.lobby('organizer')).read()).toMatchObject({ game });
    table.event.availableSeats = 0;
    const first = await table.connect('player-a', false);
    await first.read();
    const second = await table.connect('player-b', false);
    await second.read();
    const opening = await first.read();
    assert(isApiJsonObject(opening.match));
    const { id } = opening.match;
    const turn = { kind: 'turn', id, revision: 0, action: actions[0] };
    for (const command of [...rejectedOpenings[game].map((action) => ({ ...turn, action })), { ...turn, winner: 0 }]) {
        first.send(command);
        expect(await first.read()).toEqual(opening);
    }

    const observer = await table.connect('visitor', true);
    await observer.read();
    const players = [first, second];
    for (const [revision, action] of actions.entries()) {
        await vi.advanceTimersByTimeAsync(1000);
        players[revision % 2].send({ ...turn, revision, action });
        const view = await observer.read();
        expect(view.match).toMatchObject({ revision: revision + 1, history: actions.slice(0, revision + 1) });
        if (revision + 1 === actions.length) {
            expect(view.turnDeadline).toBeUndefined();
            expect(view.match).toMatchObject({ result: { winner, reason } });
        }
        else {
            expect(view.turnDeadline).toBe(Date.now() + 30000);
        }
        if (revision === 2) {
            await vi.advanceTimersByTimeAsync(1000);
            players[1] = await table.connect('player-b', false);
            const resumed = await players[1].read();
            expect(resumed.match).toEqual(view.match);
            expect(resumed.turnDeadline).toBe(view.turnDeadline);
            players[1].send({ ...turn, action: actions[3] });
            expect(await players[1].read()).toEqual(resumed);
        }
    }
    const scores = await table.lobby('visitor', { kind: 'standings' });
    expect(await scores.read()).toMatchObject({ computer: [], people: [{ wins: 1 }, { losses: 1 }] });
});

it('accepts an entering-king declaration only before expiry', () => {
    const game = Shogi.Position.newBySFEN(senteCamp);
    assert(game);
    const match = { ...createMatch(shogi, 'camp'), position: toPosition(game) };
    const play = { game: 'shogi', match } as const;
    const action = { kind: 'turn', id: 'camp', revision: 0, action: 'declare' };
    const command = { seat: 0, paused: false, action, turnDeadline: 30000, now: 29999 } as const;
    expect(computeRoundAction(play, command).play.match).toMatchObject({ history: ['declare'], result: { winner: 0, reason: 'Entering king' } });
    expect(computeRoundAction(play, { ...command, now: 30000 }).play.match).toMatchObject({ history: [], result: { winner: 1, reason: 'Time expired' } });
});

it('keeps the Chess pawn on b7 until a complete promotion is received', () => {
    let play = createRoundMatch('chess', 'pawn');
    const moves = 'a4 h5 a5 h4 a6 h3 axb7 hxg2'.split(' ');
    for (const [revision, action] of moves.entries()) {
        play = computeRoundAction(play, {
            seat: revision % 2 ? 1 : 0,
            paused: false,
            turnDeadline: undefined,
            now: 0,
            action: { kind: 'turn', id: 'pawn', revision, action }
        }).play;
    }
    const command = { seat: 0, paused: false, turnDeadline: 30000, now: 29000 } as const;
    const turn = { kind: 'turn', id: 'pawn', revision: 8 };
    expect(computeRoundAction(play, { ...command, action: { ...turn, action: 'bxa8' } }).play).toEqual(play);
    const next = computeRoundAction(play, { ...command, action: { ...turn, action: 'bxa8=N' } }).play;
    expect(next.match).toMatchObject({ history: [...moves, 'bxa8=N'], position: { fen: expect.stringMatching(/^N/) } });
});

async function playComputerGame<P extends TurnState>(
    game: typeof chessFinishes[number]['game'],
    rules: TableRules<P, string>,
    chooseTurn: (position: P, level: 'Easy', random: number) => string | undefined
) {
    const random = createSeededRandom(3);
    using choice = vi.spyOn(Math, 'random').mockImplementation(random);
    const table = await openTable(game);
    table.event.mixed = true;
    table.event.players = ['player-a'];
    table.event.availableSeats = 1;
    expect(await (await table.lobby('organizer')).read()).toMatchObject({ game });
    table.event.availableSeats = 0;
    const human = await table.connect('player-a', false);
    let { match } = await human.read();
    assert(isApiJsonObject(match));
    const { id } = match;

    let position = rules.initial();
    let revision = 0;
    while (revision < 650 && !position.result) {
        const action = chooseTurn(position, 'Easy', random());
        assert(action);
        human.send({ kind: 'turn', id, revision, action });
        match = (await human.read()).match;
        assert(isApiJsonObject(match) && Array.isArray(match.history));
        expect(match.history[revision]).toBe(action);

        const afterReply = revision + 2;
        while (revision < afterReply && !position.result) {
            const move = match.history[revision];
            assert(typeof move === 'string');
            const next = rules.apply(position, move);
            assert(next.right, next.left);
            position = next.right;
            revision++;
        }
        expect(match.history).toHaveLength(revision);
        expect(match.revision).toBe(revision);
        expect(match.position).toEqual(position);
    }
    assert(position.result);
    expect(match.result).toEqual(position.result);
    const { winner } = position.result;
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toMatchObject({
        people: [],
        computer: [{ wins: Number(winner === 0), losses: Number(winner === 1), draws: Number(winner === 'draw') }]
    });
}

it('Chess scores a full legal computer game separately', () => playComputerGame('chess', chess, ChessPlayer.chooseTurn), 30000);
it('Shogi scores a full legal computer game separately', () => playComputerGame('shogi', shogi, ShogiPlayer.chooseTurn), 30000);
it('Xiangqi scores a full legal computer game separately', () => playComputerGame('xiangqi', xiangqi, XiangqiPlayer.chooseTurn), 30000);

it.each([
    { player: 'human', sfen: senteCamp, first: 'declare' },
    { player: 'computer', sfen: '3K5/9/9/9/9/9/ll7/ssssgggg1/4k4 b B4N2L16P2rb2p 1', first: '6a5a' }
])('scores a Shogi computer round when the $player declares', async ({ sfen, first }) => {
    const game = Shogi.Position.newBySFEN(sfen);
    assert(game);
    using start = vi.spyOn(shogi, 'initial').mockReturnValue(toPosition(game));
    using reply = vi.spyOn(ShogiPlayer, 'chooseTurn').mockReturnValue('declare');
    await playComputerGame('shogi', shogi, () => first);
});
