import { expect, it } from 'vitest';

import { chooseTurn } from '../src/hnefatafl/choose-turn.ts';
import {
    hnefatafl,
    squares,
    type Action,
    type Position
} from '../src/hnefatafl/hnefatafl.ts';
import { isAction, isPosition } from '../src/hnefatafl/is-position.ts';
import { legalTurns } from '../src/hnefatafl/movement.ts';

function move(text: string): Action {
    const [from, to] = text.split('-');
    return { from: squares.indexOf(from), to: squares.indexOf(to) };
}

function play(position: Position, text: string): Position {
    for (const step of text.split(' ')) {
        const result = hnefatafl.apply(position, move(step));
        expect(result.left, step).toBeUndefined();
        position = result.right!;
    }
    return position;
}

function setup(king: string, attackers: string, defenders = ''): Position {
    return {
        side: 0,
        prior: [],
        board: squares.map((square) =>
            square === king ? 'king' : attackers.split(' ').includes(square) ? 'attacker' : defenders.split(' ').includes(square) ? 'defender' : null
        )
    };
}

it('starts with 24 attackers and 12 defenders around the king and allows a corner escape', () => {
    const start = hnefatafl.initial();
    expect(start.board.filter((piece) => piece === 'attacker')).toHaveLength(24);
    expect(start.board.filter((piece) => piece === 'defender')).toHaveLength(12);
    expect(start.board[squares.indexOf('f6')]).toBe('king');
    expect(isPosition(start, [])).toBe(true);
    const transcript = 'b6-b8 d6-d3 a4-c4 e5-c5 c4-a4 e6-e3 a4-c4 f6-b6 c4-a4 b6-b1 a4-c4 b1-a1';
    const end = play(start, transcript);
    expect(end.result?.winner).toBe(1);
    expect(isPosition(end, transcript.replaceAll('-', '–').split(' '))).toBe(true);
    expect(legalTurns(end)).toEqual([]);
});

it('awards a third occurrence with the same side to the attackers', () => {
    const cycle = 'a4-c4 e5-b5 c4-a4 b5-e5';
    const second = play(hnefatafl.initial(), cycle);
    expect(second.result).toBeUndefined();
    expect(play(second, cycle).result?.winner).toBe(0);
});

it('blocks jumping and wrapping, reserves corners and allows passage through an empty throne', () => {
    const position = setup('f4', 'a2 d6 a7 b7 k8');
    for (const text of ['a2-a1', 'd6-f6', 'a7-c7', 'k8-a7', 'a7-b6', 'f4-f5']) {
        expect(hnefatafl.apply(position, move(text)).left).toBeDefined();
    }
    expect(play(position, 'd6-g6').board[squares.indexOf('g6')]).toBe('attacker');
    expect(isAction({ from: 0, to: 121 })).toBe(false);
    expect(isAction(move('a2-a3'))).toBe(true);
    expect(isPosition({ ...position, board: [] }, [])).toBe(false);
    expect(isPosition({ ...position, result: { winner: 1, reason: 'escape' } }, [])).toBe(false);
});

it('captures against the empty throne and across a line in one placement', () => {
    const initial = setup('h8', 'd2 b6 h5', 'c6 e6');
    const next = play(initial, 'd2-d6');
    expect(next.board.filter((piece) => piece === 'defender')).toHaveLength(0);
    expect(initial.board.filter((piece) => piece === 'defender')).toHaveLength(2);
    expect(play(setup('f6', 'd2 b6 h5', 'e6'), 'd2-d6').board[squares.indexOf('e6')]).toBe('defender');
});

it('captures a shieldwall against the corner while sparing the king', () => {
    const next = play(setup('c1', 'b2 c2 d4', 'b1'), 'd4-d1');
    expect(next.board[squares.indexOf('b1')]).toBeNull();
    expect(next.board[squares.indexOf('c1')]).toBe('king');
});

it('allows a king to enter a trap without being captured by an unrelated move', () => {
    const defended = play({ ...setup('f6', 'e5 g5 f4 b2', 'a8'), side: 1 }, 'f6-f5');
    expect(defended.result).toBeUndefined();
    expect(play(defended, 'b2-b3').result).toBeUndefined();
});

it('surrounds a king beside the throne and leaves an edge king safe', () => {
    expect(play(setup('f5', 'e5 g5 a4'), 'a4-f4').result).toEqual({ winner: 0, reason: 'King captured' });
    expect(play(setup('f1', 'e1 g1 a2', 'c8'), 'a2-f2').result).toBeUndefined();
});

it('requires a complete ring around every defender', () => {
    const ring = setup('f6', 'd6 e5 e7 f4 f8 g5 g7 h3', 'f5');
    expect(play(ring, 'h3-h6').result?.winner).toBe(0);
    expect(play(ring, 'h3-h5').result).toBeUndefined();
});

it('distinguishes a supported exit fort from a vulnerable wall', () => {
    const wall = setup('f1', 'a5 k6 k8', 'e1 e2 e3 f3 g3 g2 g1');
    expect(play(wall, 'a5-a6').result?.winner).toBe(1);
    expect(play(setup('f1', 'a5 k6 k8', 'e1 e2 f3 g2 g1'), 'a5-a6').result).toBeUndefined();
});

it('chooses legal moves on both sides and takes immediate wins', () => {
    const escape = { ...setup('b1', 'h1 h4 h5'), side: 1 as const };
    for (const level of ['Easy', 'Medium', 'Hard'] as const) {
        expect(legalTurns(escape)).toContainEqual(chooseTurn(escape, level, 0));
    }
    expect(chooseTurn(escape, 'Hard', 0)).toEqual(move('b1-a1'));
    const siege = setup('f5', 'e5 g5 a4');
    expect(chooseTurn(siege, 'Medium', 0)).toEqual(move('a4-f4'));
});

it('draws with a lone attacker against a lone king and awards immobilization to the mover', () => {
    expect(play(setup('f6', 'a4'), 'a4-c4').result?.winner).toBe('draw');
    expect(play(setup('f1', 'e1 g1 a2'), 'a2-f2').result).toEqual({ winner: 0, reason: 'No legal moves' });
});

it('rejects a forged third occurrence when the history shows only one cycle', () => {
    const cycle = 'a4-c4 e5-b5 c4-a4 b5-e5';
    const history = cycle.replaceAll('-', '–').split(' ');
    const repeated = play(hnefatafl.initial(), cycle + ' ' + cycle);
    expect(isPosition(repeated, [...history, ...history])).toBe(true);
    expect(isPosition(repeated, history)).toBe(false);
    expect(isPosition(repeated, ['a4–a1'])).toBe(false);
});
