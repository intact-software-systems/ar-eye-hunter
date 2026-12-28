// @vitest-environment happy-dom
import { Chess } from 'chess.js';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';

import { ChessBoard } from '../../src/chess/chess-board.tsx';
import { toPosition } from '../../src/chess/chess.ts';

it('keeps White at the bottom when Black moves on a fixed board', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const game = new Chess();
    game.move('e4');
    const turns: string[] = [];
    flushSync(() =>
        root.render(
            <ChessBoard position={toPosition(game, [])} seat={1} orientation={0} disabled={false} ended={false} onTurn={(move) => turns.push(move)} />
        )
    );
    expect(board.querySelector('button')?.getAttribute('aria-label')).toMatch(/^a8 Black rook/);
    flushSync(() => board.querySelector<HTMLButtonElement>('[aria-label^="e7 "]')!.click());
    flushSync(() => board.querySelector<HTMLButtonElement>('[aria-label^="e5 "]')!.click());
    expect(turns).toEqual(['e5']);
});

it('keeps the selected pawn on Cancel until deselection or a completed promotion', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const turns: string[] = [];
    let pending = false;
    const position = toPosition(new Chess('7k/P7/8/8/8/8/8/7K w - - 0 1'), []);
    flushSync(() =>
        root.render(
            <ChessBoard
                position={position}
                seat={0}
                orientation={0}
                disabled={false}
                ended={false}
                onTurn={(move) => turns.push(move)}
                onActionPending={(value) => {
                    pending = value;
                }}
            />
        )
    );
    const pawn = board.querySelector<HTMLButtonElement>('[aria-label^="a7 "]')!;
    const target = board.querySelector<HTMLButtonElement>('[aria-label^="a8 "]')!;
    flushSync(() => pawn.click());
    flushSync(() => target.click());
    expect(pending).toBe(true);
    flushSync(() => Array.from(board.querySelectorAll('button')).find((button) => button.textContent === 'Cancel')!.click());
    expect(target.disabled).toBe(false);
    expect(turns).toEqual([]);
    expect(pending).toBe(true);
    flushSync(() => pawn.click());
    expect(pending).toBe(false);
    flushSync(() => pawn.click());
    flushSync(() => target.click());
    flushSync(() => Array.from(board.querySelectorAll('button')).find((button) => button.textContent === 'Promote to knight')!.click());
    expect(turns).toEqual(['a8=N']);
    expect(pending).toBe(false);
});
