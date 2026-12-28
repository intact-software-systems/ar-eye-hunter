// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import * as Shogi from 'tsshogi';
import { expect, it } from 'vitest';

import { BackgammonBoard } from '../../src/backgammon/backgammon-board.tsx';
import type { Action, Position } from '../../src/backgammon/legal-turns.ts';
import { ShogiBoard } from '../../src/shogi/shogi-board.tsx';
import { toPosition } from '../../src/shogi/shogi.ts';

it('lets Gote drop from the upper hand while Sente stays at the bottom', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const turns: string[] = [];
    const position = toPosition(Shogi.Position.newBySFEN('8k/9/9/9/9/9/9/9/K8 w Bb 1')!);
    flushSync(() =>
        root.render(
            <ShogiBoard position={position} seat={1} orientation={0} disabled={false} ended={false} onTurn={(turn) => turns.push(turn)} />
        )
    );
    const hands = board.querySelectorAll('[aria-label$=" hand"]');
    expect(hands[0].getAttribute('aria-label')).toBe('Gote hand');
    expect(hands[1].querySelector('button')?.disabled).toBe(true);
    expect(board.querySelector('[aria-label="Shogi board"] button')?.getAttribute('aria-label')).toContain('9a');
    flushSync(() => hands[0].querySelector('button')!.click());
    board.querySelector<HTMLButtonElement>('[aria-label^="5e "]')!.click();
    expect(turns).toEqual(['B*5e']);
});

it('lets Onyx enter from the upper bar and finish both dice on the fixed board', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const turns: Action[] = [];
    let pending = false;
    const position: Position = { points: Array(24).fill(0), bar: [1, 1], dice: [2, 3], off: [14, 14], side: 1 };
    flushSync(() =>
        root.render(
            <BackgammonBoard
                onActionPending={(value) => pending = value}
                position={position}
                seat={1}
                orientation={0}
                disabled={false}
                ended={false}
                onTurn={(turn) => turns.push(turn)}
            />
        )
    );
    const bar = board.querySelector<HTMLButtonElement>('[aria-label="Onyx bar, 1 available"]')!;
    expect(bar.style.gridRow).toBe('1');
    expect(board.querySelector<HTMLButtonElement>('[aria-label^="Ivory bar"]')?.disabled).toBe(true);
    flushSync(() => bar.click());
    const entry = board.querySelector<HTMLButtonElement>('[aria-label^="Point 2,"]')!;
    expect(entry.style.gridRow).toBe('2');
    flushSync(() => entry.click());
    expect(pending).toBe(true);
    flushSync(() => entry.click());
    expect(pending).toBe(true);
    flushSync(() => board.querySelector<HTMLButtonElement>('[aria-label^="Point 5,"]')!.click());
    expect(turns).toEqual([[{ from: -1, to: 1, die: 2 }, { from: 1, to: 4, die: 3 }]]);
    expect(pending).toBe(false);
});
