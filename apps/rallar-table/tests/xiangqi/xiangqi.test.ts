import { Chess } from '@weshell/xiangqi.js';
import { expect, it } from 'vitest';

import { isAction, isPosition } from '../../src/xiangqi/is-position.ts';
import {
    legalMoves,
    toPosition,
    xiangqi,
    type Position
} from '../../src/xiangqi/xiangqi.ts';

function setup(board: string) {
    return toPosition(new Chess(board + ' w - - 0 1'));
}

function play(position: Position, sequence: string) {
    for (const action of sequence.split(' ')) {
        const next = xiangqi.apply(position, action);
        expect(next.left, action).toBeUndefined();
        position = next.right!;
    }
    return position;
}

it('opens with Red, jumps only one cannon screen for a capture and validates exact notation on replay', () => {
    const start = xiangqi.initial();
    expect(legalMoves(start)).toHaveLength(44);
    for (const action of ['b2b7', 'b2b8', 'b2b9+', 'B2-B9', 'a6a5', 'a3b3', 'b0d1', 'a0j0', '--']) {
        expect(xiangqi.apply(start, action).left).toBeDefined();
    }
    const capture = play(start, 'b2b9');
    expect(capture.fen).toBe('rCbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/7C1/9/RNBAKABNR b - - 0 1');
    expect(isAction('b2b9')).toBe(true);
    expect(isAction('b2b9+')).toBe(false);
    expect(isPosition(structuredClone(capture), ['b2b9'])).toBe(true);
    expect(isPosition({ ...capture, side: 0 }, ['b2b9'])).toBe(false);
    expect(isPosition({ ...capture, fen: start.fen }, ['b2b9'])).toBe(false);
    expect(isPosition(capture, ['b2b7'])).toBe(false);
});

it('enforces horse legs, elephant eyes, the river, palace limits and facing generals', () => {
    const position = setup('4k4/9/9/9/P8/2B6/9/4C4/1P7/1NBK5');
    const moves = legalMoves(position);
    for (const action of ['b0a2', 'b0c2', 'c0a2', 'c4a6', 'd0c0', 'a5a4']) {
        expect(moves).not.toContain(action);
    }
    expect(moves).toEqual(expect.arrayContaining(['a5b5', 'a5a6', 'd0d1', 'c4a2']));
    const pinned = setup('4k4/9/9/9/9/9/9/4C4/9/4K4');
    expect(xiangqi.apply(pinned, 'e2d2').left).toBeDefined();
});

it('awards both mate and stalemate to the player who leaves no reply', () => {
    const mate = play(setup('4k4/9/R4R3/9/9/9/9/9/9/3K5'), 'a7e7');
    expect(mate.result).toEqual({ winner: 0, reason: 'Checkmate' });
    expect(mate.checked).toBe(true);
    expect(legalMoves(mate)).toEqual([]);
    expect(xiangqi.apply(mate, 'e9e8').left).toBeDefined();
    const stalemate = play(setup('4k4/9/R4R3/9/9/9/9/9/9/3K5'), 'a7a8');
    expect(stalemate.checked).toBe(false);
    expect(stalemate.result).toEqual({ winner: 0, reason: 'Stalemate' });
});

it('allows six checks by a rook, loses on seven, and breaks the streak after a quiet turn', () => {
    const attack = setup('4k4/9/3R5/9/9/9/9/9/9/5K3');
    const cycle = 'd7e7 e9d9 e7d7 d9e9';
    const six = play(attack, Array(3).fill(cycle).join(' '));
    expect(six.result).toBeUndefined();
    expect(play(six, 'd7e7').result).toEqual({ winner: 1, reason: 'Perpetual check' });
    expect(play(six, 'd7c7 e9d9 c7d7').result).toBeUndefined();
});

it('follows the same fleeing cannon and exempts defended targets and mutual rook trades', () => {
    const cycle = 'a2a3 i3i2 a3a2 i2i3';
    const chase = Array(3).fill(cycle).join(' ') + ' a2a3';
    expect(play(setup('4k4/9/9/9/9/9/8c/R8/9/3K5'), chase).result).toEqual({ winner: 1, reason: 'Perpetual chase' });
    expect(play(setup('4k3r/9/9/9/9/9/8c/R8/9/3K5'), chase).result).toBeUndefined();
    expect(play(setup('4k4/9/9/9/9/9/8r/R8/9/3K5'), chase).result).toBeUndefined();
});

it('allows repeated quiet boards up to thirty turns each without progress and recovers the draw', () => {
    const cycle = 'b0c2 b9c7 c2b0 c7b9';
    const history = Array(15).fill(cycle).join(' ').split(' ');
    const before = play(xiangqi.initial(), history.slice(0, 59).join(' '));
    expect(before.result).toBeUndefined();
    const draw = play(before, 'c7b9');
    expect(draw.result).toEqual({ winner: 'draw', reason: 'No progress' });
    expect(isPosition(draw, history)).toBe(true);
    expect(isPosition(draw, [...history, 'a3a4'])).toBe(false);
    expect(isPosition({ ...draw, result: undefined }, history)).toBe(false);
});

it('counts a newly screened cannon against a defended rook and ignores an unchanged cannon attack', () => {
    // Black's rook on i9 would normally protect i3. The red horse creates a screen on c3.
    const attack = setup('4k3r/9/9/9/9/9/C7r/9/1N7/3K5');
    const screen = play(attack, 'b1c3');
    expect(screen.adjudication.streaks[0]).toEqual([{ target: 'i3', attackers: ['a3'], count: 1, check: false }]);
    const quiet = play(screen, 'e9f9 d0d1');
    expect(quiet.adjudication.streaks[0]).toEqual([]);
    expect(quiet.adjudication.effective).toEqual([1, 0]);
});

it('does not count a soldier or general as a chaser, or a soldier still on its own bank as a target', () => {
    const pawn = play(setup('4k4/9/9/1r7/P8/9/9/9/9/3K5'), 'a5a6');
    expect(pawn.adjudication.forcing).toBe(false);
    const general = play(setup('4k4/9/9/9/9/9/9/3c5/9/3K5'), 'd0d1');
    expect(general.adjudication.forcing).toBe(false);
    const safe = play(setup('4k4/9/9/8p/R8/9/9/9/9/3K5'), 'a5a6');
    expect(safe.adjudication.forcing).toBe(false);
    const exposed = play(setup('4k4/9/9/9/R8/8p/9/9/9/3K5'), 'a5a4');
    expect(exposed.adjudication.forcing).toBe(true);
});

it('credits progress only for captures and forward movement by a soldier already across the river', () => {
    const approach = play(setup('4k4/9/9/9/9/P8/9/9/9/3K5'), 'a4a5 e9f9 a5b5 f9e9');
    expect(approach.adjudication.quietPlies).toBe(4);
    expect(play(approach, 'b5b6').adjudication.quietPlies).toBe(0);
    const capture = play(xiangqi.initial(), 'a3a4 a6a5 a4a5');
    expect(capture.adjudication.quietPlies).toBe(0);
    expect(isPosition({ ...capture, adjudication: { ...capture.adjudication, quietPlies: 3 } }, ['a3a4', 'a6a5', 'a4a5'])).toBe(false);
});

it('draws at 120 effective turns per seat and at the absolute limit even with fewer effective turns', () => {
    const position = xiangqi.initial();
    const effective = play({ ...position, adjudication: { ...position.adjudication, effective: [119, 119], plies: 238 } }, 'a3a4 a6a5');
    expect(effective.result).toEqual({ winner: 'draw', reason: 'Effective move limit' });
    const absolute = play({ ...position, adjudication: { ...position.adjudication, plies: 598 } }, 'a3a4 a6a5');
    expect(absolute.result).toEqual({ winner: 'draw', reason: 'Move limit' });
});

it('rejects unexpected nested snapshot fields without traversing arbitrary structures', () => {
    let nested: object = {};
    for (let i = 0; i < 20000; i++) {
        nested = { child: nested };
    }
    expect(isPosition({ ...xiangqi.initial(), adjudication: nested }, [])).toBe(false);
});
