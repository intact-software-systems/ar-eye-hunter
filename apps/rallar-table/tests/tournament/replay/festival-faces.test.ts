import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { assert, expect, test } from 'vitest';

import { toCupView } from '../../../server/tournament/cup.ts';
import { RoundBoard } from '../../../src/game-night/round-table.tsx';
import { GameBoard } from '../../../src/tournament/game-board.tsx';
import { observer, phones, play, restart, startMatch, station } from './phone-match.ts';

test('a mask cannot return after Hide and a restart preserves private submissions and public scores', () => {
    let cup = startMatch('festival-faces');
    const game = cup.assignments[0].play;
    assert(game?.game === 'festival-faces');
    for (const [index, target] of game.match.position.deal.entries()) {
        cup = restart(play(cup, 0, 'hide'));
        const red = toCupView(cup, phones[0]).assignments[0].view;
        expect(red.match?.position).toMatchObject({ placing: true });
        expect(JSON.stringify(red)).not.toContain(JSON.stringify(target));
        cup = restart(play(cup, 0, target));
        const seen = toCupView(cup, observer).assignments[0];
        expect(JSON.stringify(seen)).not.toContain(JSON.stringify(target));
        expect(toCupView(cup, phones[1]).assignments[0].view.match?.position).toMatchObject({ preview: target });
        cup = restart(play(cup, 1, 'hide'));
        cup = play(cup, 1, target);
        if (index < 2) {
            cup = restart(cup);
            expect(toCupView(cup, observer).assignments[0].view.match?.position).toMatchObject({ scores: [10 * (index + 1), 10 * (index + 1)] });
        }
    }
    const { view } = toCupView(cup, observer).finishes[0];
    expect(view.match).toMatchObject({ result: { winner: 'draw' }, position: { scores: [30, 30] } });
    expect(JSON.stringify(view)).not.toMatch(/"deal"|"orders"|"preview"/);
    const tv = renderToStaticMarkup(createElement(RoundBoard, { view, ended: true }));
    expect(tv).toContain('Round 3 comparison');
});

test('rejects malformed target deals and invalid private placements rather than replaying public labels', () => {
    const cup = play(play(startMatch('festival-faces'), 0, 'hide'), 0, [0, 1, 2, 3, 4]);
    const game = cup.assignments[0].play;
    assert(game?.game === 'festival-faces');
    const { position } = game.match;
    for (const change of [{ deal: position.deal.slice(0, 2) }, { orders: ['hide', [0, 0, 1, 2, 3]] }, { orders: ['hide'] }]) {
        const invalid = { ...game, match: { ...game.match, position: { ...position, ...change } } };
        expect(() => restart(cup, { ...cup, assignments: [{ ...cup.assignments[0], play: invalid }] })).toThrow(TypeError);
    }
});

test('a station receives the current seat only and waits for Ready before revealing a mask', () => {
    const cup = startMatch('festival-faces', true);
    const assignment = toCupView(cup, station).assignments[0];
    expect(assignment.view.match?.position).toMatchObject({ preview: expect.any(Array) });
    expect(JSON.stringify(assignment)).not.toMatch(/"deal"|"orders"/);
    const tablet = renderToStaticMarkup(createElement(GameBoard, { assignment, labels: ['Red', 'Blue'], submit() {} }));
    expect(tablet).toContain('Ready for turn');
    expect(tablet).not.toContain('Mask preview');
});
