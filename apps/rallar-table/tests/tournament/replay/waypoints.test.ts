import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { assert, expect, test } from 'vitest';

import { toCupView } from '../../../server/tournament/cup.ts';
import { RoundBoard } from '../../../src/game-night/round-table.tsx';
import { GameBoard } from '../../../src/tournament/game-board.tsx';
import { observer, phones, play, restart, startMatch, station } from './phone-match.ts';

test('replays a project against the dealt goals, disclosing only the two assigned goals at settlement', () => {
    let cup = startMatch('waypoints');
    const game = cup.assignments[0].play;
    assert(game?.game === 'waypoints');
    const goals = game.match.position.deal.slice(0, 2);
    const actions = [1, 1, 2, 2, 4, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const [revision, action] of actions.entries()) {
        cup = play(cup, revision % 2 ? 1 : 0, action);
        if (revision === 5) {
            cup = restart(cup);
            const publicView = toCupView(cup, observer).assignments[0].view;
            expect(publicView.match?.position).toMatchObject({ scores: [7, 5], goals: [] });
            expect(JSON.stringify(publicView)).not.toMatch(/"goal"|"deal"/);
            expect(toCupView(cup, phones[1]).assignments[0].view.match?.position).toMatchObject({ goal: goals[1] });
            const play = cup.assignments[0].play!;
            const match = { ...play.match, position: { ...play.match.position, deal: [0, 0, 1, 2, 3, 4] } };
            const invalid = { ...cup.assignments[0], play: { ...play, match } };
            expect(() => restart(cup, { ...cup, assignments: [invalid] })).toThrow(TypeError);
        }
    }
    const { view } = toCupView(cup, observer).finishes[0];
    expect(view.match).toMatchObject({ result: { winner: 0 }, position: { scores: [7, 5], goals } });
    expect(JSON.stringify(view)).not.toMatch(/"goal"|"deal"/);
    const tv = renderToStaticMarkup(createElement(RoundBoard, { view, ended: true }));
    expect(tv).toContain('At the summit');
});

test('requires station confirmation before a goal is revealed', () => {
    const cup = startMatch('waypoints', true);
    const assignment = toCupView(cup, station).assignments[0];
    expect(assignment.view.match?.position).toMatchObject({ goal: expect.any(Number), goals: [] });
    const screen = renderToStaticMarkup(createElement(GameBoard, { assignment, labels: ['A', 'B'], submit() {} }));
    expect(screen).toContain('Ready for turn');
});
