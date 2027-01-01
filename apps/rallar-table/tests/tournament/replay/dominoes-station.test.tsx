// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
    assert,
    expect,
    it
} from 'vitest';

import { toCupView, type Cup } from '../../../server/tournament/cup.ts';
import type { CupCommand } from '../../../src/tournament/cup.ts';
import { GameBoard } from '../../../src/tournament/game-board.tsx';
import { dominoesRound } from './dominoes-round.ts';
import { mockDominoesDeal } from './mock-dominoes-deal.ts';
import {
    play,
    startMatch,
    station
} from './phone-match.ts';

it('keeps both placement choices across a station refresh and clears them on the next turn', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const submitted: CupCommand[] = [];
    function show(cup: Cup) {
        const assignment = structuredClone(toCupView(cup, station).assignments[0]);
        flushSync(() => root.render(<GameBoard assignment={assignment} labels={['Ada', 'Bea']} submit={(command) => submitted.push(command)} />));
    }
    function click(label: string) {
        const button = Array.from(board.querySelectorAll('button')).find((button) => (button.getAttribute('aria-label') ?? button.textContent) === label);
        assert(button, label);
        flushSync(() => button.click());
    }

    using shuffle = mockDominoesDeal(dominoesRound(3).deal);
    const opening = play(startMatch('dominoes', true), 0, [4, 'right']);
    show(opening);
    click('Ready for turn · Seat 2');
    click('Tile 0–2');
    expect(board.textContent).toContain('Play left');

    show(opening);
    expect(board.textContent).toContain('Play left');
    click('Play right');
    const [turn] = submitted;
    assert(turn.type === 'turn');
    expect(turn.action).toEqual([2, 'right']);

    show(play(opening, 1, turn.action));
    expect(board.querySelector('[aria-label="Your hand"]')).toBeNull();
    click('Ready for turn · Seat 1');
    expect(board.textContent).toContain('Choose a highlighted tile');
});
