import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
    afterEach,
    assert,
    expect,
    it,
    vi
} from 'vitest';

import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { computeRoundAction } from '../../../server/compute-round-action.ts';
import { createRoundMatch, toVisibleMatch } from '../../../server/round-match.ts';
import * as Backgammon from '../../../src/backgammon/choose-turn.ts';
import { isPosition } from '../../../src/backgammon/is-position.ts';
import * as ChineseCheckers from '../../../src/chinese-checkers/choose-turn.ts';
import { RoundBoard } from '../../../src/game-night/round-table.tsx';
import { turnLabel } from '../../../src/game-night/turn-label.ts';
import * as Ludo from '../../../src/ludo/choose-turn.ts';
import * as diceSource from '../../../src/roll-die.ts';
import { mockDice } from '../../tournament/replay/mock-dice.ts';
import { raceFinishes } from '../../tournament/replay/race-finishes.ts';
import {
    openTable,
    startTable,
    type RoundTable
} from '../round-table.ts';

afterEach(() => {
    vi.useRealTimers();
});

const openings = [
    { game: 'ludo', dice: [6, 2], rejected: [-1, 4, { pawn: 0, die: 6 }], label: 'Ruby', roll: 'Die 6' },
    { game: 'chinese-checkers', dice: [], rejected: [{ from: 111, to: 102, path: [111, 102] }, { from: 118, to: 89 }], label: 'Coral', roll: undefined },
    {
        game: 'backgammon',
        dice: [4, 4, 3, 6, 2, 2],
        rejected: [[], [{ from: 0, to: 6, die: 6 }], [{ from: 0, to: 6, die: 6 }, { from: 0, to: 3, die: 3, dice: [1, 1] }]],
        label: 'Onyx',
        roll: 'Dice 3 and 6 remaining'
    }
] as const;

it.each(openings)('$game keeps the pending turn on rejected input and expires it before a deadline move', ({ game, dice, rejected, label, roll }) => {
    using rolls = mockDice(dice);
    const play = createRoundMatch(game, 'race');
    const { side } = play.match.position;
    const fixture = raceFinishes.find((entry) => entry.game === game);
    assert(fixture);
    const turn = { kind: 'turn', id: 'race', revision: 0, action: fixture.actions[0] };
    const input = { seat: side, paused: false, action: turn, turnDeadline: 30000, now: 29999 };
    for (const action of [...rejected.map((action) => ({ ...turn, action })), { ...turn, dice: [6, 6] }]) {
        expect(computeRoundAction(play, { ...input, action }).play).toEqual(play);
    }
    expect(computeRoundAction(play, { ...input, seat: side === 1 ? 0 : 1 }).play).toEqual(play);
    const spectator = { seat: null, paused: false, interrupted: false, ready: 2 };
    const view = { ...spectator, ...toVisibleMatch(game, play, null) };
    expect(turnLabel(view)).toBe(label + ' to move');
    const live = renderToStaticMarkup(createElement(RoundBoard, { view, ended: false }));
    expect(live).not.toMatch(/Your goal|Choose a|<button[^>]*>Pawn/);
    const expired = computeRoundAction(play, { ...input, now: 30000 }).play;
    expect(expired.match).toMatchObject({ revision: 1, position: play.match.position, history: [], result: { winner: 1 - side, reason: 'Time expired' } });
    if (roll) {
        expect(live).toContain(roll);
        const final = { ...spectator, ...toVisibleMatch(game, expired, null) };
        expect(renderToStaticMarkup(createElement(RoundBoard, { view: final, ended: true }))).toContain(roll);
    }
});

it.each(raceFinishes)(
    'two humans finish $game from the active seat and share the final board',
    async ({ game, dice, actions, seats, winner, reason, position }) => {
        using rolls = mockDice(dice);
        const table = await startTable(game);
        const first = await table.connect('player-a', false);
        await first.read();
        const second = await table.connect('player-b', false);
        const observer = await table.connect('visitor', true);
        let { match } = await observer.read();
        const players = [first, second];
        for (const [revision, action] of actions.entries()) {
            assert(isApiJsonObject(match));
            expect(match).toMatchObject({ revision, position: { side: seats[revision] } });
            players[seats[revision]].send({ kind: 'turn', id: match.id, revision, action });
            const update = await observer.read();
            expect(update.seat).toBeNull();
            match = update.match;
            if (revision === 2 && game === 'chinese-checkers') {
                expect(match).toMatchObject({ history: [expect.any(String), expect.any(String), 'Coral · P1 → L4'] });
            }
        }
        expect(match).toMatchObject({ revision: actions.length, result: { winner, reason }, position });
        const scores = await table.lobby('visitor', { kind: 'standings' });
        expect(await scores.read()).toMatchObject({ computer: [], people: [{ wins: 1 }, { losses: 1 }] });
    }
);

it('a Ludo six renews the same seat once, and a stale retry or reconnect keeps that deadline and die', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    using rolls = mockDice([6, 2]);
    const table = await openTable('ludo');
    table.event.title = 'Ludo (30s) · Alex';
    await (await table.lobby('organizer')).read();
    table.event.availableSeats = 0;
    const ruby = await table.connect('player-a', false);
    await ruby.read();
    const gold = await table.connect('player-b', false);
    await gold.read();
    const { match } = await ruby.read();
    assert(isApiJsonObject(match));
    const command = { kind: 'turn', id: match.id, revision: 0, action: 0 };
    await vi.advanceTimersByTimeAsync(1000);
    ruby.send(command);
    const pending = await ruby.read();
    expect(pending).toMatchObject({ turnDeadline: Date.now() + 30000, match: { revision: 1, position: { side: 0, die: 2 } } });
    await vi.advanceTimersByTimeAsync(1000);
    ruby.send(command);
    expect(await ruby.read()).toEqual(pending);
    const resumed = await table.connect('player-a', false);
    expect(await resumed.read()).toEqual(pending);
    await vi.advanceTimersByTimeAsync(29000);
    expect((await resumed.read()).match).toMatchObject({ revision: 2, result: { winner: 1, reason: 'Time expired' } });
});

it('the human clock starts after Onyx completes the opening Backgammon turn', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    using rolls = mockDice([3, 6, 4, 2]);
    using choice = vi.spyOn(Math, 'random').mockImplementation(() => {
        vi.setSystemTime(Date.now() + 1000);
        return .5;
    });
    const table = await openTable('backgammon');
    table.event.title = 'Backgammon (30s) · Alex';
    const human = await startComputerRound(table, 'backgammon');
    expect(await human.read()).toMatchObject({ turnDeadline: Date.now() + 30000, match: { revision: 1, position: { side: 0, dice: [4, 2] } } });
});

async function startComputerRound(table: RoundTable, game: typeof openings[number]['game']) {
    table.event.mixed = true;
    table.event.players = ['player-a'];
    table.event.availableSeats = 1;
    expect(await (await table.lobby('organizer')).read()).toMatchObject({ game });
    table.event.availableSeats = 0;
    return table.connect('player-a', false);
}

function chooseHumanTurn(game: typeof openings[number]['game'], { position, history }: ApiJsonObject, random: number) {
    assert(isApiJsonObject(position) && position.side === 0);
    const { side, pawns, die, count, board } = position;
    switch (game) {
        case 'ludo':
            assert(diceSource.isDie(die) && Array.isArray(pawns) && pawns.length === 2);
            assert(pawns.every((row) => Array.isArray(row) && row.every((step) => typeof step === 'number')));
            return Ludo.chooseTurn({ side, pawns, die }, 'Easy', random);
        case 'chinese-checkers':
            assert(count === 2 && Array.isArray(board) && board.every((seat) => typeof seat === 'number'));
            return ChineseCheckers.chooseTurn({ side, count, board }, 'Easy', random);
        case 'backgammon':
            assert(Array.isArray(history) && history.every((move) => typeof move === 'string'));
            assert(isPosition(position, history));
            return Backgammon.chooseTurn(position, 'Easy', random);
    }
}

it.each(
    [
        { game: 'ludo', opening: [1, 6, 2, 4] },
        { game: 'backgammon', opening: [3, 6, 4, 2] },
        { game: 'chinese-checkers', opening: [] }
    ] as const
)('$game plays all computer turns and scores the completed round', async ({ game, opening }) => {
    const dice = createSeededRandom(13);
    const humanChoice = createSeededRandom(37);
    using choice = vi.spyOn(Math, 'random').mockImplementation(createSeededRandom(71));
    using rolls = vi.spyOn(diceSource, 'rollDie').mockImplementation(() => 1 + Math.floor(dice() * 6));
    for (const face of opening) {
        rolls.mockReturnValueOnce(face);
    }

    const table = await openTable(game);
    const human = await startComputerRound(table, game);
    let { match } = await human.read();
    assert(isApiJsonObject(match));
    expect(match.revision).toBe(game === 'backgammon' ? 1 : 0);

    let moves = 0;
    while (!match.result && moves < 500) {
        const { id, revision } = match;
        assert(typeof revision === 'number');
        const action = chooseHumanTurn(game, match, humanChoice());
        assert(action !== undefined);
        human.send({ kind: 'turn', id, revision, action });
        moves++;
        match = (await human.read()).match;
        assert(isApiJsonObject(match));
        expect(match.revision).toBeGreaterThan(revision);
        if (game === 'ludo' && moves === 1) {
            expect(match).toMatchObject({
                revision: 3,
                history: ['Ruby 1 · Pass', expect.stringMatching(/^Gold 6 · Pawn \d enters$/), expect.stringMatching(/^Gold 2 · Pawn \d → 2$/)],
                position: { side: 0, die: 4 }
            });
        }
    }

    expect(match.revision).toBeGreaterThan(moves + 1);
    assert(isApiJsonObject(match.result));
    const { winner } = match.result;
    assert(winner === 0 || winner === 1);
    expect(match.position).toMatchObject({ result: match.result });
    const scores = await table.lobby('visitor', { kind: 'standings' });
    expect(await scores.read()).toMatchObject({ people: [], computer: [{ wins: winner === 0 ? 1 : 0, losses: winner === 1 ? 1 : 0, draws: 0 }] });
});
