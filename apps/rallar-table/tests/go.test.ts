import { expect, it } from 'vitest';

import { computeArea } from '../src/go/area.ts';
import { chooseTurn } from '../src/go/choose-turn.ts';
import { go, type Action, type Position } from '../src/go/go.ts';
import { computeGroup } from '../src/go/stones.ts';

const rules = go.rules(2);

function play(actions: readonly Action[], start: Position = rules.initial()) {
    let position = start;
    for (const action of actions) {
        const move = rules.apply(position, action);
        expect(move.left, String(action)).toBeUndefined();
        position = move.right!;
    }
    return position;
}

it('rejects bad wire actions, occupied points, premature scoring and suicide', () => {
    for (const action of [true, null, {}, '0', -1, 81, 0.5, 'accept']) {
        expect(go.isAction(action)).toBe(false);
    }
    const position = play([1, 80, 9]);
    for (const action of [0, 1, 9, 'agree', 'resume'] as const) {
        expect(rules.apply(position, action).left).toBeDefined();
    }
    expect(position.board[0]).toBeNull();
});

it('counts a shared liberty just once and captures a connected chain only when the last liberty closes', () => {
    const position = play([2, 0, 9, 1, 80, 10, 19]);
    expect(computeGroup(position.board, 0).liberties).toBe(1);
    const captured = play(['pass', 11], position);
    expect(captured.passes).toBe(0);
    for (const point of [0, 1, 10]) {
        expect(captured.board[point]).toBeNull();
        expect(position.board[point]).toBe(1);
    }
});

it('allows capture before checking suicide and prohibits ko even after passes and a dispute', () => {
    const ko = play([2, 1, 10, 9, 0]);
    expect(ko.board[1]).toBeNull();
    expect(rules.apply(ko, 1).left).toContain('Superko');
    const resumed = play(['pass', 'pass', 'resume'], ko);
    expect(resumed).toEqual(ko);
    expect(rules.apply(resumed, 1).left).toContain('Superko');
    expect(play([80, 79, 1], ko).board[0]).toBeNull();
});

it('rejects a board from deep in the history including when the player to move differs', () => {
    const earlier = play([40]).history[1];
    const position = rules.initial();
    const history = [earlier, ...Array.from({ length: 40 }, (_, i) => play([i]).history[1]), ...position.history];
    expect(rules.apply({ ...position, history }, 40).left).toContain('Superko');
});

it('counts stones and single-colour regions, splits no neutral points and adds komi only once', () => {
    const walls = Array.from({ length: 9 }, (_, row) => [row * 9 + 1, row * 9 + 7]).flat();
    const review = play([...walls, 'pass', 'pass']);
    expect(computeArea(review)).toMatchObject({ black: 18, white: 25.5, neutral: 45 });
    expect(rules.apply(review, 'pass').left).toBeDefined();
    expect(rules.apply(review, 0).left).toBeDefined();
    const result = play(['agree', 'agree'], review);
    expect(result.result).toEqual({ winner: 1, reason: 'Black 18 · White 25.5 · White by 7.5' });
    expect(rules.apply(result, 'resume').left).toBeDefined();
    expect(computeArea(rules.initial())).toMatchObject({ black: 0, white: 7.5, neutral: 81 });
});

it('needs two approvals for the same whole-group proposal and restores stones on a dispute', () => {
    const moves = [0, 80, 9, 79, 'pass', 'pass'] as const;
    const review = play(moves);
    const marked = play(['agree', 79], review);
    expect(marked.dead).toEqual([79, 80]);
    expect(play([80], marked).dead).toEqual([]);
    const pending = play(['agree'], marked);
    expect(pending.result).toBeUndefined();
    expect(play(['resume'], pending)).toEqual({ ...review, passes: 0, side: 1 });
    const final = play(['agree'], pending);
    expect(final.result?.winner).toBe(0);
    expect(computeArea(final)).toMatchObject({ black: 81, white: 7.5, neutral: 0 });
    expect(play([...moves, 'agree', 79, 'agree', 'agree'])).toEqual(final);
    expect(chooseTurn(pending, 'Hard', 0)).toBe('resume');
});

/** Two walls divide the board: Black owns the first `split` columns and White the rest. */
function dividedBoard(split: number): Action[] {
    return Array.from({ length: 9 }, (_, row) => [row * 9 + split - 1, row * 9 + split]).flat();
}

it.each(['Easy', 'Medium', 'Hard'] as const)('%s answers a pass with a pass once the result is settled', (level) => {
    // White leads by komi, then Black leads by more than komi; no point is left to claim.
    for (const [split, winner] of [[4, 1], [6, 0]] as const) {
        const settled = play([...dividedBoard(split), 'pass']);
        expect(chooseTurn(settled, level, 0.5)).toBe('pass');
        const scored = play(['pass', 'agree', 'agree'], settled);
        expect(scored.result?.winner).toBe(winner);
    }
});

it.each(['Easy', 'Medium', 'Hard'] as const)('%s plays on after a pass that leaves the board open', (level) => {
    for (const opening of [['pass'], [40, 20, 'pass']] as const) {
        expect(chooseTurn(play(opening), level, 0.5)).toBeTypeOf('number');
    }
});

it.each(['Easy', 'Medium', 'Hard'] as const)('%s takes the last open point that decides the game', (level) => {
    // Black owns columns 1 to 5 and White columns 6 to 9, but the shared point 4 can still change the count.
    const open = play([...dividedBoard(5).slice(2), 3, 5, 'pass']);
    expect(computeArea(open)).toMatchObject({ black: 44, white: 43.5, neutral: 1 });
    expect(chooseTurn(open, level, 0.99)).toBe(4);
});

it.each(['Easy', 'Medium', 'Hard'] as const)('finishes a scored game with %s workers on both sides', (level) => {
    let position = rules.initial();
    for (let turn = 0; turn < 250 && !position.result; turn++) {
        const action = chooseTurn(structuredClone(position), level, (turn * 0.618) % 1)!;
        expect(go.isAction(action)).toBe(true);
        position = play([action], position);
    }
    expect(position.history.length).toBeGreaterThan(20);
    expect(position.result?.reason).toContain(' by ');
});
