// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';

import { HnefataflBoard } from '../../src/hnefatafl/hnefatafl-board.tsx';
import * as Tafl from '../../src/hnefatafl/hnefatafl.ts';
import { MorrisBoard } from '../../src/morris/morris-board.tsx';
import * as Morris from '../../src/morris/morris.ts';
import { ReversiBoard } from '../../src/reversi/reversi-board.tsx';
import { reversi } from '../../src/reversi/reversi.ts';

it('maps the top left Morris point to g1 for Onyx only when facing Onyx', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const turns: Morris.Action[] = [];
    const position = Morris.playLegalTurn(Morris.morris.initial(), { from: null, to: 0, remove: null });
    const show = (orientation: 0 | 1) =>
        flushSync(() =>
            root.render(
                <MorrisBoard position={position} seat={1} orientation={orientation} disabled={false} ended={false} onTurn={(turn) => turns.push(turn)} />
            )
        );
    show(0);
    const corner = () => board.querySelector<HTMLButtonElement>('[aria-label="g1 empty available"]')!;
    expect([corner().style.left, corner().style.top]).toEqual(['87.5%', '87.5%']);
    show(1);
    expect([corner().style.left, corner().style.top]).toEqual(['12.5%', '12.5%']);
    corner().click();
    expect(turns).toEqual([{ from: null, to: 4, remove: null }]);
});

it('places the opening Reversi hint on the fifth file from the left when rotated', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const turns: string[] = [];
    flushSync(() =>
        root.render(
            <ReversiBoard position={reversi.initial()} seat={0} orientation={1} disabled={false} ended={false} onTurn={(turn) => turns.push(turn)} />
        )
    );
    const squares = board.querySelectorAll('button');
    expect(squares[20].getAttribute('aria-label')).toBe('d3 empty available');
    squares[20].click();
    expect(turns).toEqual(['d3']);
});

it('keeps the Hnefatafl defender’s move canonical through a rotated capture', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const turns: Tafl.Action[] = [];
    const position = Tafl.playLegalTurn(Tafl.hnefatafl.initial(), { from: 66, to: 69 });
    flushSync(() =>
        root.render(
            <HnefataflBoard position={position} seat={1} orientation={1} disabled={false} ended={false} onTurn={(turn) => turns.push(turn)} />
        )
    );
    const squares = board.querySelectorAll('button');
    expect(squares[0].getAttribute('aria-label')).toBe('k1 empty');
    expect(squares[60].getAttribute('aria-label')).toBe('f6 king');
    flushSync(() => squares[38].click());
    expect(squares[38].getAttribute('aria-pressed')).toBe('true');
    squares[40].click();
    expect(turns).toEqual([{ from: 82, to: 80 }]);
});
