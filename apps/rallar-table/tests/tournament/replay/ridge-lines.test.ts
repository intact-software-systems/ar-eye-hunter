import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { assert, expect, test } from 'vitest';

import { toCupView } from '../../../server/tournament/cup.ts';
import { RoundBoard } from '../../../src/game-night/round-table.tsx';
import { observer, play, restart, startMatch } from './phone-match.ts';

test('replays public orders and publishes the last ridge score on TV after eight rounds', () => {
    let cup = startMatch('ridge-lines');
    // Red reaches Snow via Pine in round two. Blue always reinforces camp.
    const orders = [4, 1, 1, 8, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0];
    for (const [index, action] of orders.entries()) {
        cup = play(cup, action === 1 ? 1 : 0, action);
        if (index === 3) {
            cup = restart(cup);
            const game = cup.assignments[0].play;
            assert(game?.game === 'ridge-lines');
            expect(game.match.position).toMatchObject({ round: 3, scores: [1, 0] });
            const match = { ...game.match, history: game.match.history.with(0, 'Unknown order') };
            const invalid = { ...cup.assignments[0], play: { ...game, match } };
            expect(() => restart({ ...cup, assignments: [invalid] })).toThrow(TypeError);
        }
    }
    const { view } = toCupView(cup, observer).finishes[0];
    expect(view.match).toMatchObject({ result: { winner: 0 }, position: { scores: [7, 0] } });
    const tv = renderToStaticMarkup(createElement(RoundBoard, { view, ended: true }));
    expect(tv).toContain('Red wins with 7');
    expect(tv).not.toContain('Site list');
});
