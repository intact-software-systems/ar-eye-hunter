import { Chess } from 'chess.js';
import { expect, it } from 'vitest';

import { chess, legalMoves, toPosition } from '../src/chess/chess.ts';
import { chooseTurn } from '../src/chess/choose-turn.ts';
import { isAction, isPosition } from '../src/chess/is-position.ts';

function play(moves: string) {
    let position = chess.initial();
    const history: string[] = [];
    for (const san of moves.split(' ')) {
        const next = chess.apply(position, san);
        expect(next.left, san).toBeUndefined();
        position = next.right!;
        history.push(san);
        expect(isPosition(JSON.parse(JSON.stringify(position)), history)).toBe(true);
    }
    return position;
}

it('accepts only canonical legal moves and stops at checkmate', () => {
    const start = chess.initial();
    expect(legalMoves(start)).toHaveLength(20);
    for (const invalid of ['e5', 'e2e4', '--', 'Nf3+', 'e4!', '0-0']) {
        expect(chess.apply(start, invalid).left).toBeDefined();
    }
    const mate = play('f3 e5 g4 Qh4#');
    expect(mate.result).toEqual({ winner: 1, reason: 'Checkmate' });
    expect(chess.apply(mate, 'e4').left).toBeDefined();
    expect(chooseTurn(mate, 'Hard', 0)).toBeUndefined();
});

it('keeps castling rights, en passant and promotion across JSON round trips', () => {
    const before = play('e4 e5 Nf3 Nc6 Bc4 Nf6');
    const castled = chess.apply(structuredClone(before), 'O-O').right!;
    expect(castled.fen).toContain('RNBQ1RK1 b kq');
    const pawn = play('e4 a6 e5 d5');
    const taken = chess.apply(structuredClone(pawn), 'exd6').right!;
    expect(new Chess(taken.fen).get('d5')).toBeUndefined();
    const promote = play('a4 h5 a5 h4 a6 h3 axb7 hxg2');
    expect(legalMoves(promote).filter((move) => move.to === 'a8').map((move) => move.promotion).sort()).toEqual(['b', 'n', 'q', 'r']);
    expect(new Chess(chess.apply(promote, 'bxa8=N').right!.fen).get('a8')?.type).toBe('n');
});

it('scores repetition, stalemate, fifty moves and insufficient material', () => {
    expect(play('Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1 Ng8').result).toEqual({ winner: 'draw', reason: 'Threefold repetition' });
    for (
        const [fen, reason] of [
            ['7k/5K2/6Q1/8/8/8/8/8 b - - 0 1', 'Stalemate'],
            ['7k/8/8/8/8/8/8/KR6 w - - 100 51', 'Fifty-move rule'],
            ['7k/8/8/8/8/8/8/K7 w - - 0 1', 'Insufficient material']
        ]
    ) {
        expect(toPosition(new Chess(fen), []).result).toEqual({ winner: 'draw', reason });
    }
});

it('rejects malformed actions, invalid positions and fabricated results', () => {
    const start = chess.initial();
    for (const action of ['a1', 'a3–b4', {}, '--', null, 'a8=K', 'e4'.repeat(100)]) {
        expect(isAction(action)).toBe(false);
    }
    for (const action of ['O-O-O+', 'R1d3', 'bxa8=N', 'Qh4#', 'Nbd2', 'e4']) {
        expect(isAction(action)).toBe(true);
    }
    for (const patch of [{ side: 1 }, { fen: 'invalid' }, { repetitions: ['bad'] }, { result: { winner: 0, reason: 'Checkmate' } }]) {
        expect(isPosition({ ...start, ...patch }, [])).toBe(false);
    }
});
it('selects legal seeded openings and converts mate in one', () => {
    const start = chess.initial();
    expect(legalMoves(start).map((move) => move.san)).toContain(chooseTurn(start, 'Easy', .25));
    const position = play('f3 e5 g4');
    for (const level of ['Medium', 'Hard'] as const) {
        expect(chooseTurn(position, level, .1)).toBe('Qh4#');
    }
});

it('rejects snapshots where the previous player ignored check or claims castling without a rook', () => {
    for (const key of ['7k/8/8/8/8/8/8/K6R w - -', '4k3/8/8/8/8/8/8/R3K3 w K -']) {
        expect(isPosition({ side: 0, fen: key + ' 0 1', repetitions: [key] }, [])).toBe(false);
    }
});

it('requires the repetition ledger to match the recorded legal SAN sequence', () => {
    const position = play('Nf3 Nf6');
    const repetitions = Array(3).fill(position.repetitions.at(-1));
    const result = { winner: 'draw', reason: 'Threefold repetition' };
    expect(isPosition({ ...position, repetitions, result }, ['Nf3', 'Nf6'])).toBe(false);
    for (const history of [['Nf3+', 'Nf6'], ['Nf3', 'Nf3'], ['Nf3', '--'], ['Nf3', 'Nc6'], ['Nf3']]) {
        expect(isPosition(position, history)).toBe(false);
    }
    const draw = 'Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1 Ng8';
    const continued = new Chess(play(draw).fen);
    continued.move('e4');
    expect(isPosition(toPosition(continued, []), [...draw.split(' '), 'e4'])).toBe(false);
});
