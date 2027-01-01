// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';

import { LudoBoard } from '../../src/ludo/ludo-board.tsx';
import { createLudo } from '../../src/ludo/ludo.ts';

it('a double click enters a pawn without spending the bonus roll', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const rules = createLudo([0, 1, 2, 3], () => 2);
    let position = { ...rules.initial(), die: 6 };
    function play(pawn: number) {
        position = rules.apply(position, pawn).right!;
    }
    function click(detail: number) {
        flushSync(() => root.render(<LudoBoard position={position} seat={position.side} orientation={0} disabled={false} ended={false} onTurn={play} />));
        const pawn = Array.from(board.querySelectorAll('button')).find((button) => button.textContent?.startsWith('Pawn 1'))!;
        flushSync(() => pawn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })));
    }
    click(1);
    expect(position.die).toBe(2);
    click(2);
    expect(position.pawns[0][0]).toBe(0);
    expect(position.side).toBe(0);
    click(0);
    expect(position.pawns[0][0]).toBe(2);
    expect(position.side).toBe(1);
});
