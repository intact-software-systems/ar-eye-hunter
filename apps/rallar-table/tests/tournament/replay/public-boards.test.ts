import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
    assert,
    expect,
    test
} from 'vitest';

import { toCupView } from '../../../server/tournament/cup.ts';
import { RoundBoard } from '../../../src/game-night/round-table.tsx';
import {
    observer,
    play,
    restart,
    startMatch
} from './phone-match.ts';
import { publicBoardFinishes } from './public-board-finishes.ts';

test.each(publicBoardFinishes)('a phone match resumes at $game with its exact board and side', ({ game, actions, reason, position }) => {
    let cup = startMatch(game);
    for (const [revision, action] of actions.entries()) {
        cup = play(cup, revision % 2 ? 1 : 0, action);
        if (revision + 1 === actions.length) {
            break;
        }
        const recovered = restart(cup);
        expect(recovered.assignments).toEqual(cup.assignments);
        cup = recovered;
    }
    const [finish] = toCupView(cup, observer).finishes;
    expect(finish.view.match).toMatchObject({ revision: actions.length, result: { winner: 0, reason }, position });
});

test.each(
    [
        { game: 'nine-mens-morris', history: ['a7', 'c5', 'd7', 'e5', 'g7'] },
        { game: 'nine-mens-morris', history: ['a7', 'c5', 'd7', 'e5', 'g7×c5×e5'] },
        { game: 'mancala', history: ['Pit 03'] },
        { game: 'hnefatafl', history: ['b6–b7–a1'] },
        { game: 'hnefatafl', history: ['b6-b7'] }
    ] as const
)('$game rejects a partial or noncanonical record $history', ({ game, history }) => {
    const cup = startMatch(game);
    const [assignment] = cup.assignments;
    assert(assignment.play);
    const match = { ...assignment.play.match, history, revision: history.length };
    const invalid = { ...assignment, play: { ...assignment.play, match } };
    expect(() => restart(cup, { ...cup, assignments: [invalid] })).toThrow(TypeError);
});

test('Mancala replays bonus sows for the same player and credits the winning store after the opponent finishes', () => {
    let cup = startMatch('mancala');
    const turns = [2, 1, 12, 2, 8, 1, 9, 3, 12, 7, 4, 12, 9, 5];
    for (const pit of turns) {
        cup = play(cup, pit < 6 ? 0 : 1, pit);
        if (cup.assignments.length) {
            cup = restart(cup);
        }
    }
    expect(toCupView(cup, observer)).toMatchObject({
        draw: { champion: 2 },
        finishes: [{ view: { match: { result: { winner: 1, reason: 'Teal 13 · Amber 35' } } } }]
    });
});

test('the defenders can escape with the king after restoring Hnefatafl', () => {
    let cup = startMatch('hnefatafl');
    const moves = [[56, 34], [58, 91], [77, 79], [70, 68], [79, 77], [59, 92], [77, 79], [60, 56], [79, 77], [56, 111], [77, 79], [111, 110]];
    for (const [revision, [from, to]] of moves.entries()) {
        cup = play(cup, revision % 2 ? 1 : 0, { from, to });
        if (revision === 7) {
            cup = restart(cup);
            expect(cup.assignments[0].play?.match.position).toMatchObject({ board: { 56: 'king' }, side: 0 });
        }
    }
    const [finish] = toCupView(cup, observer).finishes;
    expect(finish.view.match).toMatchObject({ result: { winner: 1, reason: 'King escaped' }, position: { board: { 110: 'king' } } });
});

test('a Mancala spectator sees the seed totals without personal instructions', () => {
    const cup = play(startMatch('mancala'), 0, 2);
    const { view } = toCupView(cup, observer).assignments[0];
    const board = renderToStaticMarkup(createElement(RoundBoard, { view, ended: false }));
    expect(board).toContain('Teal 1 · Amber 0');
    expect(board).not.toContain('Your store');
    expect(board).not.toContain('Choose a pit');
});
