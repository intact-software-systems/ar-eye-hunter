// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import {
    expect,
    it,
    onTestFinished
} from 'vitest';

import { GoBoard } from '../../src/go/go-board.tsx';
import * as Go from '../../src/go/go.ts';
import { HexBoard } from '../../src/hex/hex-board.tsx';
import * as Hex from '../../src/hex/hex.ts';

interface MountedBoard {
    readonly board: HTMLDivElement;
    readonly root: Root;
}

function createBoard(): MountedBoard {
    const board = document.createElement('div');
    document.body.append(board);
    const root = createRoot(board);
    onTestFinished(() => {
        root.unmount();
        board.remove();
    });
    return { board, root };
}

function press(key: string, ctrlKey = false) {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true }));
}

it.each([
    { id: 'go', corner: 'J1', right: 'H1', down: 'J2', opposite: 'A9' },
    { id: 'go-13', corner: 'N1', right: 'M1', down: 'N2', opposite: 'A13' },
    { id: 'go-19', corner: 'T1', right: 'S1', down: 'T2', opposite: 'A19' }
])('$id keeps native points, edge navigation and territory on the second face', ({ id, corner, right, down, opposite }) => {
    const { board, root } = createBoard();
    const rules = Go.definitionFor(id).rules(2);
    const opening = rules.apply(rules.initial(), 0).right!;
    const last = opening.board.length - 1;
    const turns: Go.Action[] = [];
    function show(position: Go.Position, orientation?: 0 | 1) {
        flushSync(() =>
            root.render(
                <GoBoard
                    position={position}
                    seat={1}
                    orientation={orientation}
                    ended={false}
                    disabled={false}
                    onTurn={(action) => turns.push(action)}
                />
            )
        );
        return Array.from(board.querySelectorAll<HTMLButtonElement>('button[aria-label]'));
    }

    expect(show(opening)[0].getAttribute('aria-label')).toBe(opposite + ', Black');
    const cells = show(opening, 1);
    expect(cells[0].getAttribute('aria-label')).toBe(corner + ', empty');
    expect(cells[last].getAttribute('aria-label')).toBe(opposite + ', Black');
    expect(cells[last].querySelector('i')).toBeTruthy();
    cells[0].focus();
    press('ArrowLeft');
    press('ArrowUp');
    expect(document.activeElement).toBe(cells[0]);
    press('ArrowRight');
    expect(document.activeElement?.getAttribute('aria-label')).toBe(right + ', empty');
    press('ArrowLeft');
    press('ArrowDown');
    expect(document.activeElement?.getAttribute('aria-label')).toBe(down + ', empty');
    cells[0].click();
    cells[last].click();
    expect(turns).toEqual([last]);

    const scoring = { ...opening, board: opening.board.with(last, 1), passes: 2, dead: [0] };
    const review = show(scoring, 1);
    expect(review[last].getAttribute('aria-label')).toBe(opposite + ', Black, marked dead, White territory');
    expect(review[last].textContent).toBe('×');
    expect(review[1].getAttribute('aria-label')).toBe(right + ', empty, White territory');
    review[1].click();
    review[last].click();
    expect(turns).toEqual([last, 0]);
});

it('Hex presents the canonical swap, keyboard destinations and winning chain on the opposite face', () => {
    const { board, root } = createBoard();
    const turns: Hex.Action[] = [];
    const opening = Hex.hex.apply(Hex.hex.initial(), 58).right!;
    function show(position: Hex.Position, orientation?: 0 | 1) {
        flushSync(() =>
            root.render(
                <HexBoard
                    position={position}
                    seat={1}
                    orientation={orientation}
                    ended={!!position.result}
                    disabled={!!position.result}
                    onTurn={(action) => turns.push(action)}
                />
            )
        );
        return Array.from(board.querySelectorAll<HTMLButtonElement>('button[aria-label]'));
    }

    expect(show(opening)[0].getAttribute('aria-label')).toBe('A1 empty available');
    const cells = show(opening, 1);
    expect(cells[0].getAttribute('aria-label')).toBe('K11 empty available');
    expect(cells[62].getAttribute('aria-label')).toBe('D6 Red');
    expect(cells[62].getAttribute('aria-description')).toBe('Last move');
    expect(board.textContent).toContain('Replace Red at D6 with Blue at F4');
    expect(Array.from(board.querySelectorAll('text'), (label) => label.textContent).slice(4))
        .toEqual([...'KJIHGFEDCBA', '11', '10', ...'987654321']);
    cells[0].focus();
    press('ArrowDown');
    press('ArrowRight');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('J10 empty available');
    press('End');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('A10 empty available');
    press('Home');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('K10 empty available');
    press('End', true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('A1 empty available');
    press('Home', true);
    expect(document.activeElement).toBe(cells[0]);
    cells[0].click();
    cells[62].click();
    expect(turns).toEqual([120]);

    const won: Hex.Position = {
        board: opening.board.map((_, index) => index >= 33 && index < 44 ? 1 : null),
        side: 0,
        result: { winner: 1, reason: 'Blue connected left to right' }
    };
    const finished = show(won, 1);
    expect(finished[77].getAttribute('aria-label')).toBe('K4 Blue');
    expect(finished[77].getAttribute('aria-description')).toBe('Winning chain');
    expect(board.textContent).toContain('Winning chain · A4 → B4 → C4 → D4 → E4 → F4 → G4 → H4 → I4 → J4 → K4');
});
