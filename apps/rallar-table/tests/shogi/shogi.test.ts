import * as Shogi from 'tsshogi';
import { expect, it } from 'vitest';

import { isAction, isPosition } from '../../src/shogi/is-position.ts';
import {
    legalMoves,
    shogi,
    toPosition,
    type Position
} from '../../src/shogi/shogi.ts';

function setup(sfen: string) {
    return toPosition(Shogi.Position.newBySFEN(sfen)!);
}

function play(position: Position, sequence: string) {
    for (const move of sequence.split(' ')) {
        const next = shogi.apply(position, move);
        expect(next.left, move).toBeUndefined();
        position = next.right!;
    }
    return position;
}

it('plays a bishop exchange with optional promotion, returns a captured horse as a bishop and drops it', () => {
    const start = shogi.initial();
    expect(legalMoves(start)).toHaveLength(30);
    const opening = play(start, '7g7f 3c3d');
    expect(legalMoves(opening)).toEqual(expect.arrayContaining(['8h2b', '8h2b+']));
    const exchange = play(opening, '8h2b+ 3a2b B*5e B*4d');
    expect(exchange.sfen).toBe('lnsgkg1nl/1r5s1/pppppp1pp/5bp2/4B4/2P6/PP1PPPPPP/7R1/LNSGKGSNL b - 1');
    expect(legalMoves(exchange)).not.toContain('B*5f');
    expect(isPosition(structuredClone(exchange), '7g7f 3c3d 8h2b+ 3a2b B*5e B*4d'.split(' '))).toBe(true);
});

it('forbids double pawns, occupied drops, dead ranks and unpromoted moves that strand a piece', () => {
    const position = setup('8k/2PL5/4N4/9/5+P3/9/9/9/K8 b NLP 1');
    const moves = legalMoves(position);
    for (const action of ['P*7h', 'P*4e', 'P*5a', 'L*2a', 'N*3a', 'N*3b', '7b7a', '6b6a', '5c4a']) {
        expect(moves).not.toContain(action);
        expect(shogi.apply(position, action).left).toBeDefined();
    }
    expect(moves).toEqual(expect.arrayContaining(['P*4h', 'L*2b', 'N*3c', '7b7a+', '6b6a+', '5c4a+']));
});

it('forbids only a mating pawn drop, permits a gold mate and permits a checking pawn drop with an escape', () => {
    const boxed = setup('3lkl3/3p1p3/4G4/9/9/9/9/9/K8 b GP 1');
    expect(legalMoves(boxed)).not.toContain('P*5b');
    expect(shogi.apply(boxed, 'P*5b').left).toBeDefined();
    expect(play(boxed, 'G*5b').result).toEqual({ winner: 0, reason: 'Checkmate' });
    const escape = setup('3lk4/3p1p3/4G4/9/9/9/9/9/K8 b P 1');
    const check = play(escape, 'P*5b');
    expect(check.checked).toBe(true);
    expect(legalMoves(check)).toEqual(['5a4a']);
});

it('enforces check, mate and no legal moves, including terminal recovery', () => {
    const prefix = '7g7f 3c3d 8h2b+ 4a5b B*4b';
    const check = play(shogi.initial(), prefix);
    expect(check.checked).toBe(true);
    expect(shogi.apply(check, '1c1d').left).toBeDefined();
    const mate = play(check, '5a4a 2b3a');
    expect(mate.result).toEqual({ winner: 0, reason: 'Checkmate' });
    expect(legalMoves(mate)).toEqual([]);
    expect(shogi.apply(mate, '4a5a').left).toBeDefined();
    const history = (prefix + ' 5a4a 2b3a').split(' ');
    expect(isPosition(mate, history)).toBe(true);
    expect(isPosition(mate, [...history, '4a5a'])).toBe(false);
    expect(setup('k8/9/G8/9/9/9/9/9/KR7 w - 1').result).toEqual({ winner: 0, reason: 'No legal moves' });
});

it('draws on the fourth occurrence, including the start, unless one side gave continuous check', () => {
    const cycle = '5i5h 5a5b 5h5i 5b5a';
    const three = play(shogi.initial(), cycle + ' ' + cycle);
    expect(three.result).toBeUndefined();
    const draw = play(three, cycle);
    expect(draw.result).toEqual({ winner: 'draw', reason: 'Fourfold repetition' });
    expect(isPosition(draw, Array(3).fill(cycle).join(' ').split(' '))).toBe(true);

    const attack = setup('4k4/5R3/9/9/9/9/9/9/K8 b - 1');
    const checks = '4b5b 5a4a 5b4b 4a5a';
    expect(play(attack, Array(3).fill(checks).join(' ')).result).toEqual({ winner: 1, reason: 'Perpetual check' });
    const quiet = '4b3b 5a6a 3b4b 6a5a';
    expect(play(attack, [quiet, checks, checks].join(' ')).result).toEqual({ winner: 'draw', reason: 'Fourfold repetition' });
    const defence = setup('4k4/4R4/9/9/9/9/9/9/K8 w - 1');
    const escapes = '5a4a 5b4b 4a5a 4b5b';
    expect(play(defence, Array(3).fill(escapes).join(' ')).result).toEqual({ winner: 1, reason: 'Perpetual check' });
});

it('requires a safe entering king with ten camp pieces and 28 Sente or 27 Gote points', () => {
    const sente = setup('4K4/SSSSGGGG1/LL7/9/9/9/9/9/4k4 b 2RB3P 1');
    expect(play(sente, 'declare').result).toEqual({ winner: 0, reason: 'Entering king' });
    for (
        const sfen of [
            '4K4/SSSSGGGG1/LL7/9/9/9/9/9/4k4 b 2RB2P 1',
            '4K4/SSSSGGGG1/L8/9/9/9/9/9/4k4 b 2R2B 1',
            'r3K4/SSSSGGGG1/LL7/9/9/9/9/9/4k4 b R2B3P 1'
        ]
    ) {
        const position = setup(sfen);
        expect(legalMoves(position)).not.toContain('declare');
        expect(shogi.apply(position, 'declare').left).toBeDefined();
    }
    const gote = setup('4K4/9/9/9/9/9/ll7/ssssgggg1/4k4 w B4N2L16P2rb2p 1');
    expect(play(gote, 'declare').result).toEqual({ winner: 1, reason: 'Entering king' });
    const short = setup('4K4/9/9/9/9/9/ll7/ssssgggg1/4k4 w B4N2L17P2rbp 1');
    expect(shogi.apply(short, 'declare').left).toBeDefined();
});

it('rejects noncanonical notation, illegal play and inconsistent board, hand, check or repetition state', () => {
    for (const move of ['K*5e', '7g7f!', '7g7f+', '7g7g', 'declare']) {
        expect(shogi.apply(shogi.initial(), move).left).toBeDefined();
    }
    for (const action of ['P*1a+', 'K*5a', 'p*1a', '1a1j', '7g7f!', '7g7f++', {}, null]) {
        expect(isAction(action)).toBe(false);
    }
    const position = play(shogi.initial(), '7g7f');
    for (
        const patch of [
            { sfen: 'invalid' },
            { sfen: position.sfen.replace(' - ', ' P ') },
            { side: 0 },
            { checked: true },
            { repetitions: [] },
            { repetitions: [{ ...position.repetitions[0], checked: true }, position.repetitions[1]] },
            { result: { winner: 0, reason: 'Checkmate' } }
        ]
    ) {
        expect(isPosition({ ...position, ...patch }, ['7g7f'])).toBe(false);
    }
    for (const history of [['7g7f+'], ['3c3d'], ['7g7f!'], ['declare'], ['2g2f']]) {
        expect(isPosition(position, history)).toBe(false);
    }
});
