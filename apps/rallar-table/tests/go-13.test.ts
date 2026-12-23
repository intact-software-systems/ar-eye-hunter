import { expect, it } from 'vitest';

import { createReferee } from '../server/create-referee.ts';
import { computeArea } from '../src/go/area.ts';
import { chooseTurn } from '../src/go/choose-turn.ts';
import {
    go,
    go13,
    type Action,
    type Position
} from '../src/go/go.ts';
import { computeGroup } from '../src/go/stones.ts';

const player = { gameId: 'go-13', version: 1, count: 2, groupId: 'club', principalId: 'a', owner: 'a' };

function play(actions: readonly Action[], start?: Position) {
    const rules = go13.rules(2);
    let position = start ?? rules.initial();
    for (const action of actions) {
        const move = rules.apply(position, action);
        expect(move.left, String(action)).toBeUndefined();
        position = move.right!;
    }
    return position;
}

it('selects a referee by exact identity and keeps the board size on rematch', () => {
    expect(createReferee({ ...player, gameId: 'go-12' })).toBeUndefined();
    expect(createReferee({ ...player, count: 3 })).toBeUndefined();
    expect(createReferee({ ...player, version: 2 })).toBeUndefined();
    const referee = createReferee(player);
    expect(referee).toBeDefined();
    referee!.join('a');
    referee!.join('b');
    const id = referee!.read('a').match!.id;
    referee!.accept('a', { kind: 'turn', id, revision: 0, action: 169 });
    referee!.accept('a', { kind: 'turn', id, revision: 0, action: 168 });
    expect(referee!.read('b').match).toMatchObject({ revision: 1, history: ['Black · N1'] });
    referee!.accept('a', { kind: 'resign', id, revision: 1 });
    for (const actor of ['a', 'b']) {
        referee!.accept(actor, { kind: 'rematch', id, revision: 2 });
    }
    const rematch = referee!.read('b');
    expect(rematch.seat).toBe(0);
    expect(rematch.match!.id).not.toBe(id);
    expect(rematch.match!.position).toMatchObject({ board: Array(169).fill(null) });
});

it('refuses a different size before a placement or pass and describes corners, centre and the skipped I file', () => {
    const small = go.rules(2);
    const large = go13.rules(2);
    expect(small.apply(large.initial(), 'pass').left).toBeDefined();
    expect(large.apply(small.initial(), 0).left).toBeDefined();
    expect(go.isAction(81)).toBe(false);
    expect(go13.isAction(81)).toBe(true);
    for (const action of [-1, 169, 1.5, '81']) {
        expect(go13.isAction(action)).toBe(false);
    }
    expect([0, 8, 12, 84, 156, 168].map((point) => large.describe(point, large.initial()))).toEqual([
        'Black · A13',
        'Black · J13',
        'Black · N13',
        'Black · G7',
        'Black · A1',
        'Black · N1'
    ]);
});

it('keeps opposite edges disconnected and enforces last-liberty capture, suicide and superko after a dispute', () => {
    const edges = play([12, 0, 13]);
    expect(computeGroup(edges.board, 12).liberties).toBe(2);
    const surrounded = play([167, 0, 155]);
    expect(go13.rules(2).apply(surrounded, 168).left).toContain('Suicide');
    const ko = play([166, 167, 154, 155, 168]);
    expect(ko.board[167]).toBeNull();
    const resumed = play(['pass', 'pass', 'resume'], ko);
    expect(resumed).toEqual(ko);
    expect(go13.rules(2).apply(resumed, 167).left).toContain('Superko');
    expect(play([0, 1, 167], resumed).board[168]).toBeNull();
});

it('counts shared regions as neutral, requires renewed approval after a change and clears disputed marks', () => {
    const walls = Array.from({ length: 13 }, (_, row) => [row * 13 + 1, row * 13 + 11]).flat();
    const review = play([...walls, 'pass', 'pass']);
    expect(computeArea(review)).toMatchObject({ black: 26, white: 33.5, neutral: 117 });
    const marked = play(['agree', 167, 'agree'], review);
    expect(marked.result).toBeUndefined();
    expect(marked.dead).toHaveLength(13);
    expect(chooseTurn(marked, 'Hard', 0)).toBe('resume');
    expect(play(['resume'], marked)).toEqual({ ...review, passes: 0, side: 1 });
    expect(play(['agree'], marked).result).toEqual({ winner: 0, reason: 'Black 169 · White 7.5 · Black by 161.5' });
});

it.each(['Medium', 'Hard'] as const)('takes a corner capture past the ninth row at %s', (level) => {
    expect(chooseTurn(play([167, 168, 0, 1]), level, 0)).toBe(155);
});

it.each(['Easy', 'Medium', 'Hard'] as const)('plays both seats to a score at %s', (level) => {
    let position = go13.rules(2).initial();
    for (let turn = 0; turn < 500 && !position.result; turn++) {
        const action = chooseTurn(structuredClone(position), level, (turn * 0.618) % 1)!;
        expect(go13.isAction(action)).toBe(true);
        position = play([action], position);
    }

    expect(position.result?.reason).toContain(' by ');
});
