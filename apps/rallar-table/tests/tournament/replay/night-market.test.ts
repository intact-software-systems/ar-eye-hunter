import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';

import { toCupView } from '../../../server/tournament/cup.ts';
import { RoundBoard } from '../../../src/game-night/round-table.tsx';
import { nightMarketActions } from './party-actions.ts';
import { observer, play, restart, startMatch } from './phone-match.ts';

test('restores an investment and retains its payout through the last market day on TV', () => {
    let cup = startMatch('night-market');
    const seats = [0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0] as const;
    for (const [revision, seat] of seats.entries()) {
        cup = play(cup, seat, nightMarketActions[revision]);
        if (revision === 1 || revision === 4) {
            cup = restart(cup);
        }
    }
    const { view } = toCupView(cup, observer).finishes[0];
    expect(view.match).toMatchObject({ result: { winner: 0 }, position: { scores: [9, 3] } });
    const tv = renderToStaticMarkup(createElement(RoundBoard, { view, ended: true }));
    expect(tv).toContain('9 coins');
});
