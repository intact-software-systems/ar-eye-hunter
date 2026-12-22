import { expect, it } from 'vitest';

import {
    counts,
    legalMoves,
    reversi,
    type Position
} from '../../src/reversi/reversi.ts';
import { createMatch, playTurn } from '../../src/table-match.ts';

it('offers four openings and flips only bracketed discs without touching the old board', () => {
    const start = reversi.initial();
    expect(legalMoves(start).toSorted()).toEqual(['c4', 'd3', 'e6', 'f5']);
    const next = reversi.apply(start, 'c4').right!;
    expect(next.board).toEqual({ c4: 0, d4: 0, e4: 0, d5: 0, e5: 1 });
    expect(next.side).toBe(1);
    expect(start.board.d4).toBe(1);
    for (const move of ['c4', 'd4', 'a1', 'i5', 'e99', 'constructor']) {
        expect(reversi.apply(next, move).left).toBeDefined();
    }
});
it('closes multiple lines at once and stops at gaps and edges', () => {
    const position: Position = { side: 1, board: { a1: 1, b2: 0, d4: 0, e5: 0, f6: 1, c4: 0, c6: 1, b3: 0, a3: 1, h2: 0, g2: 1 } };
    const next = reversi.apply(position, 'c3').right!;
    expect(next.board).toEqual({ ...position.board, c3: 1, b2: 1, b3: 1, d4: 1, e5: 1 });
    expect(reversi.apply({ side: 1, board: { h2: 0, g2: 1 } }, 'a3').left).toBeDefined();
});

it('passes automatically with exactly one revision per placement and finishes 64–0', () => {
    const board: Record<string, 0 | 1> = {};
    for (const file of 'abcdefgh') {
        for (let rank = 2; rank <= 8; rank++) {
            board[file + rank] = 0;
        }
    }
    const position: Position = { side: 0, board: { ...board, b1: 1, c1: 0, e1: 1, f1: 0, g1: 0, h1: 0 } };
    const match = { ...createMatch(reversi, 'game'), position };
    const next = playTurn(reversi, match, { id: 'game', revision: 0, seat: 0, action: 'a1' });
    expect(next.position.side).toBe(0);
    expect(next.position.passed).toBe(1);
    const end = playTurn(reversi, next, { id: 'game', revision: 1, seat: 0, action: 'd1' });
    expect(end.history).toEqual(['a1', 'd1']);
    expect(end.revision).toBe(2);
    expect(end.result?.winner).toBe(0);
    expect(counts(end.position)).toEqual([64, 0]);
    expect(legalMoves(end.position)).toEqual([]);
    expect(reversi.apply(end.position, 'a1').left).toBeDefined();
});

it('draws when neither seat has a placement even with empty squares', () => {
    const next = reversi.apply({ side: 0, board: { a1: 0, b1: 1, h6: 1, h7: 1, h8: 1 } }, 'c1').right!;
    expect(counts(next)).toEqual([3, 3]);
    expect(next.result?.winner).toBe('draw');
});
