import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
    assert,
    expect,
    test
} from 'vitest';

import { raceFinishes } from '../../../fixtures/race-finishes.ts';
import { toCupView } from '../../../server/tournament/cup.ts';
import { RoundBoard } from '../../../src/game-night/round-table.tsx';
import { mockDice } from './mock-dice.ts';
import {
    observer,
    play,
    restart,
    startMatch,
    station
} from './phone-match.ts';

test.each(raceFinishes)(
    '$game phone play rebuilds its exact opening and active history without rolling again',
    ({ game, dice, actions, reason, winner, seats, position }) => {
        using rolls = mockDice(dice);
        let cup = startMatch(game);
        for (const [revision, action] of actions.entries()) {
            if ([0, 1, 3, actions.length - 1].includes(revision)) {
                const recovered = restart(cup);
                expect(recovered.assignments).toEqual(cup.assignments);
                cup = recovered;
            }
            const match = cup.assignments[0].play?.match;
            assert(match);
            expect(match).toMatchObject({ revision, position: { side: seats[revision] } });
            cup = play(cup, match.position.side, action);
        }
        const [finish] = toCupView(cup, observer).finishes;
        expect(finish.view.match).toMatchObject({ revision: actions.length, position, result: { winner, reason } });
    }
);

test.each(raceFinishes)('$game station follows the active seat and leaves only the result after restart', ({ game, dice, actions, winner, label }) => {
    using rolls = mockDice(dice);
    let cup = startMatch(game, true);
    for (const action of actions) {
        const { view } = toCupView(cup, station).assignments[0];
        assert(view.seat !== null);
        cup = play(cup, view.seat, action);
    }
    const [finish] = toCupView(cup, observer).finishes;
    expect(finish).toMatchObject({ allowed: [], view: { game, seat: null, match: { result: { winner } } } });
    const board = renderToStaticMarkup(createElement(RoundBoard, { view: finish.view, ended: true }));
    expect(board).toContain(label);
    expect(board).not.toMatch(/Choose a|Reset turn|Your goal| available/);
    expect(toCupView(restart(cup), observer)).toMatchObject({ draw: { champion: winner + 1 }, assignments: [], finishes: [] });
});

test.each(
    [
        {
            game: 'ludo',
            dice: [6, 2],
            invalid: [{ die: 0 }, { die: 2.5 }, { die: '2' }],
            history: ['Ruby 6 · Pass', 'Gold 6 · Pawn 1 enters', 'Ruby 0 · Pawn 1 enters']
        },
        {
            game: 'backgammon',
            dice: [3, 6, 5, 5],
            invalid: [{ dice: [3, 0] }, { dice: [4, 4.5] }, { dice: [1] }, { dice: [3, 4, 5] }],
            history: ['6-6 1/7 1/4', '3-6 1/7', '3-6 Pass', '3-7 1/7 1/4']
        },
        { game: 'chinese-checkers', dice: [], invalid: [{ count: 6 }], history: ['Coral · N1 ⇄ M5', 'Coral · P1 → L4', 'Coral · N1 → M5 · Ocean passes'] }
    ] as const
)('$game refuses forged moves, pending choices and revisions', ({ game, dice, invalid, history }) => {
    using rolls = mockDice(dice);
    const fixture = raceFinishes.find((entry) => entry.game === game);
    assert(fixture);
    const opening = startMatch(game);
    const first = opening.assignments[0].play;
    assert(first);
    const cup = play(opening, first.match.position.side, fixture.actions[0]);
    const [assignment] = cup.assignments;
    const active = assignment.play;
    assert(active);
    for (
        const change of [
            { revision: 0 },
            { position: { ...active.match.position, side: 1 - active.match.position.side } },
            ...invalid.map((fields) => ({ position: { ...active.match.position, ...fields } })),
            ...history.map((move) => ({ history: [move] }))
        ]
    ) {
        const altered = { ...active, match: { ...active.match, ...change } };
        expect(() => restart(cup, { ...cup, assignments: [{ ...assignment, play: altered }] })).toThrow(TypeError);
    }
});

test('Backgammon rejects tied opening dice in an unplayed match', () => {
    using rolls = mockDice([3, 6]);
    const cup = startMatch('backgammon');
    const [assignment] = cup.assignments;
    const active = assignment.play;
    assert(active);
    const position = { ...active.match.position, dice: [4, 4] };
    const tied = { ...active, match: { ...active.match, position } };
    expect(() => restart(cup, { ...cup, assignments: [{ ...assignment, play: tied }] })).toThrow(TypeError);
});
