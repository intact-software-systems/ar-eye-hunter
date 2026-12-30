// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import * as Shogi from 'tsshogi';
import { expect, it } from 'vitest';

import { MancalaBoard } from '../../src/mancala/mancala-board.tsx';
import { mancala } from '../../src/mancala/mancala.ts';
import { ShogiBoard } from '../../src/shogi/shogi-board.tsx';
import { toPosition } from '../../src/shogi/shogi.ts';
import { XiangqiBoard } from '../../src/xiangqi/xiangqi-board.tsx';
import { xiangqi } from '../../src/xiangqi/xiangqi.ts';

it('keeps the upper row sowing left into the left store for Amber', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const turns: number[] = [];
    const position = mancala.apply(mancala.initial(), 0).right!;
    flushSync(() =>
        root.render(
            <MancalaBoard position={position} seat={1} orientation={0} disabled={false} ended={false} onTurn={(pit) => turns.push(pit)} />
        )
    );
    expect(board.textContent).toContain('Sow left');
    expect(board.querySelector('button')?.getAttribute('aria-label')).toMatch(/^Pit 12,/);
    board.querySelector('button')!.click();
    expect(turns).toEqual([12]);
});

it('keeps Black at the top for fixed Xiangqi and releases a cancelled selection', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const turns: string[] = [];
    let pending = false;
    const position = xiangqi.apply(xiangqi.initial(), 'a3a4').right!;
    flushSync(() =>
        root.render(
            <XiangqiBoard
                position={position}
                seat={1}
                orientation={0}
                disabled={false}
                ended={false}
                onActionPending={(value) => pending = value}
                onTurn={(move) => turns.push(move)}
            />
        )
    );
    expect(board.querySelector('button')?.getAttribute('aria-label')).toMatch(/^a9 Black chariot/);
    const soldier = board.querySelector<HTMLButtonElement>('[aria-label^="a6 "]')!;
    flushSync(() => soldier.click());
    expect(pending).toBe(true);
    flushSync(() => soldier.click());
    expect(pending).toBe(false);
    flushSync(() => soldier.click());
    flushSync(() => board.querySelector<HTMLButtonElement>('[aria-label^="a5 "]')!.click());
    expect(pending).toBe(false);
    expect(turns).toEqual(['a6a5']);
});

it('keeps a rotated Gote promotion pending through cancellation until a choice is played', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const turns: string[] = [];
    let pending = false;
    const position = toPosition(Shogi.Position.newBySFEN('8k/9/9/9/9/4p4/9/9/K8 w - 1')!);
    flushSync(() =>
        root.render(
            <ShogiBoard
                position={position}
                seat={1}
                orientation={1}
                disabled={false}
                ended={false}
                onActionPending={(value) => pending = value}
                onTurn={(move) => turns.push(move)}
            />
        )
    );
    const target = board.querySelector<HTMLButtonElement>('[aria-label^="5g "]')!;
    flushSync(() => board.querySelector<HTMLButtonElement>('[aria-label^="5f "]')!.click());
    flushSync(() => target.click());
    flushSync(() => board.querySelector<HTMLButtonElement>('[aria-label="Promotion"] button:last-child')!.click());
    expect(pending).toBe(true);
    expect(turns).toEqual([]);
    flushSync(() => target.click());
    flushSync(() => board.querySelector<HTMLButtonElement>('[aria-label="Promotion"] button')!.click());
    expect(turns).toEqual(['5f5g+']);
    expect(pending).toBe(false);
});
