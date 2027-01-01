// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
    expect,
    it,
    onTestFinished
} from 'vitest';

import { ChineseCheckersBoard } from '../../src/chinese-checkers/chinese-checkers-board.tsx';
import { chineseCheckers, type Action } from '../../src/chinese-checkers/chinese-checkers.ts';
import { LudoBoard } from '../../src/ludo/ludo-board.tsx';
import { StigespillBoard } from '../../src/stigespill/stigespill-board.tsx';
import { SugorokuBoard } from '../../src/sugoroku/sugoroku-board.tsx';

const second = { seat: 1, disabled: false, ended: false };

function createBoard() {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    return {
        board,
        show: (view: React.ReactNode) => flushSync(() => root.render(view))
    };
}

it('rotates Ludo stacks and the home lane without changing the pawn that moves', () => {
    const { board, show } = createBoard();
    const position = { side: 1, die: 1, pawns: [[-1, -1, -1, -1], [0, 0, 55, 56]] };
    const actions: number[] = [];
    const play = (pawn: number) => actions.push(pawn);
    const stack = () => board.querySelector<HTMLButtonElement>('[aria-label="Move Gold 1, 2"]')!;
    show(<LudoBoard {...second} position={position} onTurn={play} />);
    expect(stack().style.left).toBe('90%');
    show(<LudoBoard {...second} position={position} onTurn={play} orientation={1} />);
    expect(stack().style.left).toBe('10%');
    expect(parseFloat(stack().style.top)).toBeCloseTo(43.33);
    expect(stack().textContent).toBe('×2');
    stack().click();
    const lane = board.querySelector<HTMLButtonElement>('[aria-label="Move Gold 3"]')!;
    expect(parseFloat(lane.style.left)).toBeCloseTo(36.67);
    lane.click();
    expect(actions).toEqual([0, 2]);
});

it('moves Ocean from the lower camp using the original Chinese Checkers hole numbers', () => {
    const { board, show } = createBoard();
    const position = { ...chineseCheckers.rules(2).initial(), side: 1 };
    const turns: Action[] = [];
    const play = (action: Action) => turns.push(action);
    const hole = (label: string) => board.querySelector<HTMLButtonElement>('[aria-label="' + label + '"]')!;
    show(<ChineseCheckersBoard {...second} position={position} onTurn={play} />);
    expect(parseFloat(hole('Ocean A1').style.top)).toBeLessThan(5);
    show(<ChineseCheckersBoard {...second} position={position} onTurn={play} orientation={1} />);
    expect(parseFloat(hole('Ocean A1').style.top)).toBeGreaterThan(95);
    flushSync(() => hole('Select D4').click());
    hole('Move to E9').click();
    expect(turns).toEqual([{ from: 9, to: 18 }]);
});

it('shows both Tactical targets and sends the chosen pawn on the turned Stigespill board', () => {
    const { board, show } = createBoard();
    const position = { side: 1, pawns: [[0, 0], [0, 23]], choosing: true, die: 3, last: 23 };
    const turns: number[] = [];
    show(<StigespillBoard {...second} position={position} onTurn={(pawn) => turns.push(pawn)} orientation={1} />);
    expect(board.textContent).toContain('Pawn 1 → 23Pawn 2 → 6');
    const targets = Array.from(board.querySelectorAll('rect[stroke-dasharray]'), (rect) => rect.parentElement?.textContent);
    expect(targets).toEqual(['6', '23']);
    expect(board.querySelector('rect[stroke-dasharray]')?.parentElement?.getAttribute('transform')).toBe('translate(240 0)');
    board.querySelectorAll('button')[1].click();
    expect(turns).toEqual([1]);
});

it('keeps the Sugoroku detour destination and route choice together after a turn', () => {
    const { board, show } = createBoard();
    const position = { side: 1, stops: [5, 0], resting: [false, false], die: 2, choosing: true, last: 5 };
    const turns: string[] = [];
    show(<SugorokuBoard {...second} position={position} onTurn={(route) => turns.push(route)} orientation={1} />);
    const targets = Array.from(board.querySelectorAll('circle[stroke-dasharray]'), (circle) => circle.parentElement?.textContent);
    expect(targets).toEqual(['1', '2']);
    expect(board.querySelector('circle[stroke-dasharray]')?.parentElement?.parentElement?.getAttribute('transform')).toBe('translate(420 67)');
    const ridge = board.querySelectorAll('button')[1];
    expect(ridge.textContent).toBe('Ridge → 4 · detour to 1');
    ridge.click();
    expect(turns).toEqual(['ridge']);
});
