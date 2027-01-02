import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
    assert,
    expect,
    test
} from 'vitest';

import { chessFinishes } from '../../../fixtures/chess-finishes.ts';
import { goGames } from '../../../fixtures/event-games.ts';
import { forcedPassOpening } from '../../../fixtures/forced-pass-opening.ts';
import { goFinishes } from '../../../fixtures/go-finishes.ts';
import {
    computeCup,
    createCup,
    toCupView
} from '../../../server/tournament/cup.ts';
import { toTournamentView } from '../../../server/tournament/to-tournament-view.ts';
import { RoundBoard } from '../../../src/game-night/round-table.tsx';
import { gameFor } from '../../../src/tournament/cup.ts';
import { estimateFinish } from '../../../src/tournament/estimate-finish.ts';
import { hexReversiFinishes } from './hex-reversi-finishes.ts';
import {
    observer,
    phones,
    play,
    restart,
    startMatch,
    station
} from './phone-match.ts';
import { publicBoardFinishes } from './public-board-finishes.ts';

const leagueEstimates = [
    { game: 'go', minutes: 45, pace: '15' },
    { game: 'go-13', minutes: 75, pace: '15 or 30' },
    { game: 'go-19', minutes: 135, pace: '15 or 60' },
    { game: 'chess', minutes: 75, pace: '15 or 30' },
    { game: 'shogi', minutes: 105, pace: '15 or 45' },
    { game: 'xiangqi', minutes: 75, pace: '15 or 30' },
    { game: 'hex', minutes: 45, pace: '15' },
    { game: 'reversi', minutes: 45, pace: '15' },
    { game: 'battleship', minutes: 45, pace: '15' },
    { game: 'dominoes', minutes: 45, pace: '15' },
    { game: 'nine-mens-morris', minutes: 55, pace: '15 or 20' },
    { game: 'mancala', minutes: 45, pace: '15' },
    { game: 'ludo', minutes: 75, pace: '15 or 30' },
    { game: 'chinese-checkers', minutes: 75, pace: '15 or 30' },
    { game: 'backgammon', minutes: 55, pace: '15 or 20' },
    { game: 'hnefatafl', minutes: 75, pace: '15 or 30' }
] as const;

test('replays the exact Hex opening swap, keeps the seats and resumes Red on the vacated cell', () => {
    const swapped = play(play(startMatch('hex'), 0, 58), 1, 'swap');
    const restored = restart(swapped);
    const [assignment] = restored.assignments;
    expect(assignment.players).toEqual([1, 2]);
    const game = assignment.play;
    assert(game?.game === 'hex');
    expect(game.match).toMatchObject({ revision: 2, history: ['D6', 'Swap D6 → F4'], position: { side: 0, last: 38 } });
    expect(game.match.position.board[58]).toBeNull();
    expect(game.match.position.board[38]).toBe(1);
    expect(play(restored, 0, 58).assignments[0].play?.match.history).toEqual(['D6', 'Swap D6 → F4', 'D6']);

    for (
        const history of [
            ['D6', 'Swap E6 → F5'],
            ['D6', 'Swap D6 → D6'],
            ['D6', 'D6'],
            ['D6', 'Swap D6 → F4', 'Swap D6 → F4'],
            ['D6', 'Swap D6 → F4', 'F4']
        ]
    ) {
        const match = { ...game.match, history, revision: history.length };
        const invalid = { ...assignment, play: { ...game, match } };
        expect(() => restart({ ...restored, assignments: [invalid] })).toThrow(TypeError);
    }
});

test('Reversi replay uses the actual side after a forced pass and rejects a recorded pass action', () => {
    let cup = startMatch('reversi');
    for (const [revision, square] of forcedPassOpening.entries()) {
        cup = play(cup, revision % 2 ? 1 : 0, square);
    }
    const restored = restart(cup);
    const [assignment] = restored.assignments;
    const game = assignment.play;
    assert(game?.game === 'reversi');
    expect(game.match).toMatchObject({ revision: 8, history: forcedPassOpening, position: { side: 1, passed: 0 } });
    const continued = restart(play(restored, 1, 'e3'));
    expect(continued.assignments[0].play?.match).toMatchObject({
        history: [...forcedPassOpening, 'e3'],
        position: { side: 0 }
    });
    const match = { ...game.match, revision: 9, history: [...forcedPassOpening, 'pass'] };
    const invalid = { ...assignment, play: { ...game, match } };
    expect(() => restart({ ...restored, assignments: [invalid] })).toThrow(TypeError);
});

test.each([...hexReversiFinishes, ...publicBoardFinishes, ...chessFinishes, ...goFinishes])(
    'a shared $game station finishes on a read-only TV board, with only the score surviving restart',
    (finishCase) => {
        const { game, actions, label, reason } = finishCase;
        const winner = 'winner' in finishCase ? finishCase.winner : 0;
        let cup = startMatch(game, true);
        expect(toCupView(cup, station).assignments[0]).toMatchObject({ ready: [0, 1], allowed: [0, 1] });
        for (const [revision, action] of actions.entries()) {
            cup = play(cup, revision % 2 ? 1 : 0, action);
        }
        const [finish] = toCupView(cup, observer).finishes;
        expect(finish).toMatchObject({
            allowed: [],
            view: { seat: null, game, match: { result: { winner, reason } } }
        });
        const html = renderToStaticMarkup(createElement(RoundBoard, { view: finish.view, ended: true }));
        expect(html).toContain(label);
        expect(html).not.toContain(' available');
        const recovered = toCupView(restart(cup), observer);
        expect(recovered).toMatchObject({ finishes: [], assignments: [], draw: { champion: winner + 1 } });
    }
);

test.each(leagueEstimates)(
    'a mixed $game league budgets $minutes minutes and plays Checkers next',
    ({ game, minutes, pace }) => {
        const entrants = [1, 2, 3, 4].map((id) => ({ ...observer.roster.entrants[0], id, owner: 'phone-' + id }));
        const roster = { ...observer.roster, format: 'round-robin' as const, entrants, nextId: 5, mixedGames: true };
        const view = toTournamentView({ ...observer, roster }, null, {
            game,
            tableCount: 2,
            mode: 'auto',
            showingInvitation: false
        });
        expect(estimateFinish(view)).toContain(
            'about ' + minutes + ' minutes from start at ' + pace + ' minutes per match'
        );
        const { preview } = view;
        assert(preview);
        expect(preview.draw.matches.map((match) => gameFor(preview, match))).toEqual([
            game,
            game,
            'checkers',
            'checkers',
            game,
            game
        ]);
    }
);

test.each(leagueEstimates)(
    'a witnessed $game knockout draw swaps the next seats while rescheduling keeps them',
    ({ game }) => {
        const entrants = [1, 2, 3, 4].map((id) => ({ ...observer.roster.entrants[0], id, owner: null }));
        const roster = { ...observer.roster, format: 'knockout' as const, entrants, nextId: 5 };
        const host = { ...observer, roster, actor: { ...observer.actor, principalId: 'host' } };
        const cup = createCup(roster, game, 1).right;
        assert(cup);
        const attempt = { slot: 1, attempt: 1 };
        const called = computeCup(cup, { ...attempt, type: 'physical' }, host).right;
        assert(called);
        const first = computeCup(called, { ...attempt, type: 'report', seat: 0, outcome: 'draw' }, host).right;
        assert(first);
        const disputed = computeCup(first, { ...attempt, type: 'report', seat: 1, outcome: 1 }, host).right;
        assert(disputed);
        const witness = { ...attempt, type: 'witness' } as const;
        expect(computeCup(disputed, witness, host).left).toBeDefined();
        const reset = computeCup(disputed, { ...attempt, type: 'reschedule' }, host).right;
        expect(reset?.draw.matches[0]).toMatchObject({ attempt: 2, players: [1, 2] });
        const agreed = computeCup(disputed, { ...attempt, type: 'report', seat: 1, outcome: 'draw' }, host).right;
        assert(agreed);
        expect(computeCup(agreed, witness, host).right?.draw.matches[0]).toMatchObject({ attempt: 2, players: [2, 1] });
    }
);

test.each(goGames)('%s restores a disputed ko on phones without losing the earlier boards', (game) => {
    const size = { go: 9, 'go-13': 13, 'go-19': 19 }[game];
    const corner = size * size - 1;
    const west = corner - 1;
    const north = corner - size;
    let cup = startMatch(game);
    const line = [west - 1, west, north - 1, north, corner, 'pass', 'pass', corner, corner, 'resume'];
    for (const [revision, action] of line.entries()) {
        cup = play(cup, revision % 2 ? 1 : 0, action);
    }
    const restored = restart(cup);
    expect(restored.assignments).toEqual(cup.assignments);
    const [assignment] = restored.assignments;
    const active = assignment.play;
    assert(active && (active.game === 'go' || active.game === 'go-13' || active.game === 'go-19'));
    const { match } = active;
    expect(match.position).toMatchObject({ side: 1, dead: [], agreed: false, passes: 0 });
    expect(match.position.history).toHaveLength(6);
    expect(match.position.board).toHaveLength(size * size);
    const recapture = {
        type: 'turn',
        slot: 1,
        attempt: 1,
        seat: 1,
        id: match.id,
        revision: match.revision,
        action: west
    } as const;
    expect(computeCup(restored, recapture, phones[1]).left).toBeDefined();
    expect(play(restored, 1, 0).assignments[0].play?.match.revision).toBe(11);
    const { history, ...position } = match.position;
    for (
        const fields of [
            { history: [...match.history.slice(0, -1), 'Black · Resume play'] },
            { position: { ...position, board: position.board.with(0, 0) } },
            { position: { ...position, history: history.slice(1) } }
        ]
    ) {
        const altered = { ...active, match: { ...match, position, ...fields } };
        expect(() => restart(cup, { ...cup, assignments: [{ ...assignment, play: altered }] })).toThrow(TypeError);
    }
});
