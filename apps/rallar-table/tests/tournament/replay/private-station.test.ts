import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { assert, expect, test } from 'vitest';

import { computeCup, toCupView, type Cup } from '../../../server/tournament/cup.ts';
import { GameBoard } from '../../../src/tournament/game-board.tsx';
import { callPair, observer, phones, play, station } from './phone-match.ts';

function stationScreen(cup: Cup) {
    const assignment = toCupView(cup, station).assignments[0];
    return renderToStaticMarkup(createElement(GameBoard, { assignment, labels: ['Red', 'Blue'], submit() {} }));
}

test.each(['lantern-case', 'word-ferries'] as const)('%s covers each private turn at a paired station', (game) => {
    const called = callPair(game, true);
    expect(stationScreen(called)).toContain('Ready · Seat 1');
    expect(stationScreen(called)).toContain('Ready · Seat 2');
    const ready = { type: 'ready', slot: 1, attempt: 1 } as const;
    const first = computeCup(called, { ...ready, seat: 0 }, station);
    assert(first.right, first.left);
    expect(toCupView(first.right, station).assignments[0].view.match).toBeUndefined();
    const second = computeCup(first.right, { ...ready, seat: 1 }, station);
    assert(second.right, second.left);
    let cup = second.right;
    for (const seat of [0, 1, 0] as const) {
        const screen = stationScreen(cup);
        expect(screen).toContain('Ready for turn · Seat ' + (seat + 1));
        expect(screen).not.toMatch(/Your cargo|Private notes|Your evidence/);
        const acting = toCupView(cup, station).assignments[0].view;
        const publicView = toCupView(cup, observer).assignments[0].view;
        for (const phone of phones) {
            expect(toCupView(cup, phone).assignments[0].view).toEqual(publicView);
        }
        expect(acting.seat).toBe(seat);
        expect(publicView.seat).toBeNull();
        expect(JSON.stringify(acting)).not.toMatch(/"deal"|"inspections"|"orders"|"seals"/);
        const revision = acting.match!.revision;
        if (game === 'word-ferries') {
            expect(acting.match?.position).toMatchObject({ rack: expect.stringMatching(/^[A-Z]{8}$/) });
            expect(publicView.match?.position).toMatchObject({ rack: '' });
        }
        else {
            expect(acting.match?.position).toMatchObject({ notes: revision === 2 ? [{ lead: 0 }] : [] });
            expect(publicView.match?.position).toMatchObject({ notes: [] });
        }
        if (revision < 2) {
            cup = play(cup, seat, game === 'word-ferries' ? 'pass' : seat);
        }
    }
});
