// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
    assert,
    expect,
    it
} from 'vitest';

import { toCupView, type Cup } from '../../server/tournament/cup.ts';
import type { CupCommand } from '../../src/tournament/cup.ts';
import { GameBoard } from '../../src/tournament/game-board.tsx';
import {
    play,
    startMatch,
    station
} from '../tournament/replay/phone-match.ts';

it('covers the deployment on page hide and keeps the ship selection only for the current seat', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const submitted: CupCommand[] = [];
    function show(cup: Cup) {
        const [assignment] = toCupView(cup, station).assignments;
        flushSync(() => root.render(<GameBoard assignment={assignment} labels={['Ada', 'Bea']} submit={(command) => submitted.push(command)} />));
    }
    function click(label: string) {
        const button = Array.from(board.querySelectorAll('button')).find((button) => button.textContent === label);
        assert(button);
        flushSync(() => button.click());
    }

    const opening = startMatch('battleship', true);
    show(opening);
    click('Ready for turn · Seat 1');
    const ship = board.querySelector('select');
    assert(ship);
    ship.value = '3';
    flushSync(() => ship.dispatchEvent(new Event('change', { bubbles: true })));
    expect(board.textContent).toContain('Tap where the Submarine');
    window.dispatchEvent(new Event('pagehide'));
    expect(board.querySelector('select')).toBeNull();
    expect(submitted).toEqual([]);
    click('Ready for turn · Seat 1');
    expect(board.textContent).toContain('Tap where the Submarine');
    click('Deploy fleet');
    expect(board.querySelector('select')).toBeNull();
    const [turn] = submitted;
    assert(turn.type === 'turn');
    show(play(opening, 0, turn.action));
    expect(board.querySelector('select')).toBeNull();
    click('Ready for turn · Seat 2');
    expect(board.textContent).toContain('Tap where the Carrier');
});
