import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
    assert,
    expect,
    test
} from 'vitest';

import { computeCup, toCupView } from '../../../server/tournament/cup.ts';
import { RoundBoard } from '../../../src/game-night/round-table.tsx';
import { GameBoard } from '../../../src/tournament/game-board.tsx';
import {
    dominoesRound,
    otherDominoesHandsAndStock,
    privateDominoesFields
} from './dominoes-round.ts';
import { mockDominoesDeal } from './mock-dominoes-deal.ts';
import {
    callPair,
    observer,
    phones,
    play,
    restart,
    startMatch,
    station
} from './phone-match.ts';

const rounds = [
    { seed: 1, winner: 0, reason: 'Ruby went out · 9 points', counts: [0, 1], stockCount: 14 },
    { seed: 31, winner: 1, reason: 'Blocked · Ivory earns 18 points', counts: [8, 4], stockCount: 0 },
    { seed: 46, winner: 'draw', reason: 'Blocked · Equal pips', counts: [3, 1], stockCount: 0 }
] as const;

test.each(rounds)('recovers phone turns and only publishes the played chain and scores for $reason', ({ seed, winner, reason, counts, stockCount }) => {
    const { deal, turns } = dominoesRound(seed);
    using shuffle = mockDominoesDeal(deal);
    let cup = startMatch('dominoes');
    for (const { seat, action } of turns) {
        const recovered = restart(cup);
        expect(recovered.assignments).toEqual(cup.assignments);
        const { view } = toCupView(recovered, observer).assignments[0];
        expect(JSON.stringify(view)).not.toMatch(privateDominoesFields);
        cup = play(recovered, seat, action);
    }
    const [finish] = toCupView(cup, observer).finishes;
    expect(finish).toMatchObject({
        allowed: [],
        view: { seat: null, match: { result: { winner, reason }, position: { counts, stockCount } } }
    });
    expect(JSON.stringify(finish)).not.toMatch(privateDominoesFields);
    const markup = renderToStaticMarkup(createElement(RoundBoard, { view: finish.view, ended: true }));
    expect(markup).toContain(reason);
    expect(markup).toContain('aria-label="Chain"');
    expect(markup).not.toMatch(/Your hand|<button/);
    const restored = toCupView(restart(cup), observer);
    expect(restored).toMatchObject({ assignments: [], finishes: [] });
    if (winner === 'draw') {
        expect(restored.draw.matches[0]).toMatchObject({ attempt: 2, players: [2, 1] });
        const replay = computeCup(cup, { type: 'call', slot: 1, attempt: 2, station: null }, observer);
        assert(replay.right);
        expect(toCupView(replay.right, phones[0])).toMatchObject({ assignments: [{ allowed: [1] }], finishes: [] });
    }
    else {
        expect(restored.draw.champion).toBe(winner + 1);
    }
});

test('stations conceal the current hand, including when a draw keeps the same player', () => {
    const { deal, turns } = dominoesRound(41);
    using shuffle = mockDominoesDeal(deal);
    let cup = startMatch('dominoes', true);
    for (const { seat, action } of turns) {
        const assignment = toCupView(cup, station).assignments[0];
        const game = cup.assignments[0].play;
        assert(game?.game === 'dominoes');
        expect(assignment.view).toMatchObject({ seat, match: { position: { hand: game.match.position.hands[seat] } } });
        expect(JSON.stringify(assignment)).not.toMatch(otherDominoesHandsAndStock);
        const screen = renderToStaticMarkup(createElement(GameBoard, { assignment, labels: ['A', 'B'], submit() {} }));
        expect(screen).toContain('Ready for turn');
        expect(screen).not.toContain('Your hand');
        cup = play(cup, seat, action);
    }
    const [finish] = toCupView(cup, station).finishes;
    expect(finish.view.match?.result).toEqual({ winner: 0, reason: 'Blocked · Ruby earns 6 points' });
    expect(JSON.stringify(finish)).not.toMatch(privateDominoesFields);
});

test('no phone receives a hand until both are ready', () => {
    const called = callPair('dominoes', false);
    const ready = computeCup(called, { type: 'ready', slot: 1, attempt: 1, seat: 0 }, phones[0]);
    assert(ready.right);
    for (const phone of phones) {
        expect(toCupView(ready.right, phone).assignments[0].view.match).toBeUndefined();
    }
});

test('rejects incomplete or malformed deals even when the hands and stock agree, and refuses altered draws or passes', () => {
    const { deal, turns } = dominoesRound(41);
    using shuffle = mockDominoesDeal(deal);
    const opening = startMatch('dominoes');
    const [first] = opening.assignments;
    const active = first.play;
    assert(active?.game === 'dominoes');
    for (const invalid of [deal.slice(0, -1), deal.with(27, deal[0]), deal.with(27, [5, 4]), deal.with(27, [4, 7]), [...deal.slice(0, -1), ['4', 5]]]) {
        const position = { ...active.match.position, deal: invalid, stock: invalid.slice(14) };
        const altered = { ...active, match: { ...active.match, position } };
        expect(() => restart(opening, { ...opening, assignments: [{ ...first, play: altered }] })).toThrow(TypeError);
    }
    let drawn = opening;
    for (const { seat, action } of turns.slice(0, 3)) {
        drawn = play(drawn, seat, action);
    }
    const [assignment] = drawn.assignments;
    const game = assignment.play;
    assert(game?.game === 'dominoes');
    const { position, history } = game.match;
    expect(history).toEqual(['Ruby · 1–4 right', 'Ivory · 2–4 right', 'Ruby drew a tile']);
    for (
        const change of [
            { position: { ...position, stock: position.stock.toReversed() } },
            { position: { ...position, hands: position.hands.toReversed() } },
            { position: { ...position, passed: true } },
            { history: history.with(0, 'Ruby · 1–4 left') },
            { history: history.with(2, 'Ivory drew a tile') },
            { history: history.with(2, 'Ruby passed') }
        ]
    ) {
        const altered = { ...game, match: { ...game.match, ...change } };
        expect(() => restart(drawn, { ...drawn, assignments: [{ ...assignment, play: altered }] })).toThrow(TypeError);
    }
});
