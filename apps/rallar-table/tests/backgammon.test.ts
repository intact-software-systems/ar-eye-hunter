import { expect, it, vi } from 'vitest';

import { TableAuthority } from '../src/online/table-authority.ts';
import { isTableSnapshot } from '../src/online/table-protocol.ts';

import { backgammon, createBackgammon, opening } from '../src/backgammon/backgammon.ts';
import { chooseTurn } from '../src/backgammon/choose-turn.ts';
import { isAction, isPosition } from '../src/backgammon/is-position.ts';
import { bar, legalTurns, off, playStep, type Position } from '../src/backgammon/legal-turns.ts';
import { createMatch, playTurn } from '../src/table-match.ts';

function board(stacks: Partial<Record<number, number>>, dice: Position['dice'], barCounts: Position['bar'] = [0, 0]): Position {
    const points = Array.from({ length: 24 }, (_, index) => stacks[index] ?? 0);
    const remaining = [15 - barCounts[0], 15 - barCounts[1]] as [number, number];
    for (const stack of points) {
        remaining[stack < 0 ? 1 : 0] -= Math.abs(stack);
    }
    return { points, dice, bar: barCounts, off: remaining, side: 0 };
}

function scriptedGame(faces: number[]) {
    const dice = faces.values();
    return createBackgammon(() => {
        const face = dice.next();
        if (face.done) {
            throw new Error('No more dice in this game');
        }
        return face.value;
    });
}

it('rerolls opening ties, plays both dice for the higher seat, and consumes no rolls on replays or rejections', () => {
    const rules = scriptedGame([4, 4, 3, 6, 5, 5, 4, 1]);
    const start = createMatch(rules, 'race');
    expect(start.position).toMatchObject({ side: 1, dice: [3, 6], bar: [0, 0], off: [0, 0] });
    expect(isPosition(start.position, [])).toBe(true);
    const turn = { id: 'race', seat: 1, revision: 0, action: [{ from: 0, to: 6, die: 6 }, { from: 11, to: 14, die: 3 }] } as const;
    expect(playTurn(rules, start, { ...turn, action: [] })).toBe(start);
    expect(playTurn(rules, start, { ...turn, action: turn.action.slice(1) })).toBe(start);
    const next = playTurn(rules, start, turn);
    expect(next.position).toMatchObject({ side: 0, dice: [5, 5] });
    expect(next.history).toEqual(['3-6 1/7 12/15']);
    expect(playTurn(rules, next, turn)).toBe(next);
    expect(isPosition(next.position, next.history)).toBe(true);
    expect(isPosition(next.position, ['6-3 1/7 12/15'])).toBe(false);
    const reply = playTurn(rules, next, { id: 'race', seat: 0, revision: 1, action: legalTurns(next.position)[0] });
    expect(reply.position.dice).toEqual([4, 1]);
});

it('forces re-entry onto a blot before moving again and cannot land on a made point', () => {
    const start = board({ 0: 1, 21: -1, 22: -2 }, [2, 3], [1, 0]);
    const entry = { from: bar, to: 21, die: 3 };
    expect(legalTurns(start)).toEqual([[entry, { from: 21, to: 19, die: 2 }]]);
    const hit = playStep(start, entry);
    expect(hit.bar).toEqual([0, 1]);
    expect(hit.points[21]).toBe(1);
    expect(start.points[21]).toBe(-1);
});

it('passes only if both entries are blocked, including doubles', () => {
    const blocked = board({ 2: 2, 23: -2 }, [1, 1], [1, 0]);
    expect(legalTurns(blocked)).toEqual([[]]);
    expect(backgammon.apply(blocked, []).right?.side).toBe(1);
    expect(chooseTurn(blocked, 'Hard', 0)).toEqual([]);
});

it('uses both dice even when the higher die first would block the second', () => {
    const start = board({ 17: -2, 7: 1, 5: -2 }, [2, 5], [1, 0]);
    expect(legalTurns(start)).toEqual([[{ from: bar, to: 22, die: 2 }, { from: 7, to: 2, die: 5 }]]);
});

it('prefers the higher die when either but only one can be used', () => {
    expect(legalTurns(board({ 17: -2 }, [2, 5], [1, 0]))).toEqual([[{ from: bar, to: 19, die: 5 }]]);
});

it('uses four moves on doubles, including repeated moves of one checker', () => {
    const start = board({ 20: 1, 2: -1 }, [5, 5]);
    const turns = legalTurns(start);
    expect(turns).toEqual([[20, 15, 10, 5].map((from) => ({ from, to: from - 5, die: 5 }))]);
    expect(backgammon.apply(start, turns[0].slice(0, 3)).left).toBeDefined();
});

it('allows overshooting only from the farthest point after every checker is home', () => {
    const start = board({ 0: 1, 6: 1, 23: -1 }, [1, 6]);
    expect(legalTurns(start).map((turn) => turn[0].from)).toEqual([6, 6]);
    const home = board({ 0: 1, 3: 1, 23: -1 }, [5, 6]);
    expect(legalTurns(home).every((turn) => turn[0].from === 3 && turn[0].to === off)).toBe(true);
});

it.each([
    { stacks: { 0: 1, 12: -1 }, reason: 'Single · 1 point' },
    { stacks: { 0: 1, 12: -15 }, reason: 'Gammon · 2 points' },
    { stacks: { 0: 1, 5: -1, 12: -14 }, reason: 'Backgammon · 3 points' }
])('ends with $reason and never rolls for a finished game', ({ stacks, reason }) => {
    const rules = scriptedGame([5, 2]);
    const start = board(stacks, [1, 3]);
    const end = rules.apply(start, [{ from: 0, to: off, die: 3 }]).right!;
    expect(end.result).toEqual({ winner: 0, reason });
    expect(legalTurns(end)).toEqual([]);
    expect(chooseTurn(end, 'Hard', 0)).toBeUndefined();
    expect(rules.initial().dice).toEqual([5, 2]);
});

it('rejects malformed actions, fabricated openings, incorrect totals, and forged outcomes', () => {
    const start = opening([6, 1]);
    expect(isAction([])).toBe(true);
    expect(isAction(legalTurns(start)[0])).toBe(true);
    for (const value of [null, {}, [null], Array(2), [{ from: 0, to: 25, die: 2 }], [{ from: 0, to: 1, die: 0 }], Array(5).fill({ from: 0, to: 1, die: 1 })]) {
        expect(isAction(value)).toBe(false);
    }
    for (
        const patch of [{ dice: [0, 1] }, { dice: [1, 1] }, { dice: [7, 2] }, { side: 1 }, { points: [] }, { bar: [0, 1] }, { off: [1, 0] }, {
            result: { winner: 0, reason: 'Single · 1 point' }
        }]
    ) {
        expect(isPosition({ ...start, ...patch }, [])).toBe(false);
    }
});

it('Medium makes a point without leaving exposed checkers on the opening 6–1', () => {
    const position = opening([6, 1]);
    const next = chooseTurn(position, 'Medium', 0)!.reduce(playStep, position);
    expect(next.points).not.toContain(1);
    expect(next.points.filter((count) => count >= 2)).toHaveLength(5);
});

it.each(
    [
        { sequence: 42, levels: ['Easy', 'Medium', 'Hard'] },
        { sequence: 17589, levels: ['Medium'] }
    ] as const
)('finishes a replayable computer race using only the current dice for $levels', ({ sequence, levels }) => {
    let seed: number = sequence;
    const rules = createBackgammon(() => {
        seed = seed * 16807 % 2147483647;
        return 1 + Math.floor(6 * seed / 2147483647);
    });
    let match = createMatch(rules, 'race');
    for (let turn = 0; turn < 250 && !match.result; turn++) {
        const { position, revision, id } = match;
        const level = levels[turn % levels.length];
        const action = chooseTurn(position, level, 0.75)!;
        match = playTurn(rules, match, { id, seat: position.side, revision, action });
        expect(match.revision).toBe(turn + 1);
    }
    expect(match.result).toBeDefined();
    expect(isPosition(match.position, match.history)).toBe(true);
    expect(isPosition(match.position, [...match.history, '1-2 Pass'])).toBe(false);
});

it('keeps one accepted roll when the authority receives a duplicate and rebinds a guest session', () => {
    const host = { principalId: 'host', sessionId: 'one', generationId: 'first' };
    const guest = { principalId: 'guest', sessionId: 'two', generationId: 'second' };
    const participants = [host, guest];
    const rules = scriptedGame([6, 2, 2, 2, 1, 5]);
    const authority = new TableAuthority({ rules, owner: host.principalId, epoch: 1, newId: () => 'match' });
    const command = { game: rules.id, version: rules.version, matchId: 'match', revision: 0 };
    authority.decide(host, { ...command, id: 'one', kind: 'ready' }, participants);
    const start = authority.decide(guest, { ...command, id: 'two', kind: 'ready' }, participants);
    const intent = { ...command, id: 'move', kind: 'turn', action: legalTurns(start.match.position)[0] } as const;
    const accepted = authority.decide(host, intent, participants);
    expect(accepted.match.position.dice).toEqual([2, 2]);
    expect(authority.decide(host, intent, participants).match).toBe(accepted.match);
    const phone = { ...guest, sessionId: 'three', generationId: 'third' };
    const recovered = authority.decide(phone, { ...command, id: 'three', kind: 'ready', revision: 1 }, [host, phone]);
    expect(recovered.seats[1]).toEqual(phone);
    expect(recovered.match).toBe(accepted.match);
    expect(isTableSnapshot(recovered, rules, isPosition)).toBe(true);
    const reply = authority.decide(phone, {
        ...command,
        id: 'reply',
        revision: 1,
        kind: 'turn',
        action: legalTurns(recovered.match.position)[0]
    }, [host, phone]);
    expect(reply.match.position.dice).toEqual([1, 5]);
});

it('scores a backgammon for Onyx when Ivory has no checkers off and one on the bar', () => {
    const start: Position = { ...board({ 12: 14, 23: -1 }, [3, 4], [1, 0]), side: 1 };
    const end = backgammon.apply(start, [{ from: 23, to: off, die: 4 }]).right;
    expect(end?.result).toEqual({ winner: 1, reason: 'Backgammon · 3 points' });
});

it('selects legal turns on all levels and decodes accepted history without browser randomness', () => {
    const rules = scriptedGame([5, 2, 2, 2, 4, 3, 6, 5]);
    const match = createMatch(rules, 'race');
    vi.stubGlobal('crypto', undefined);
    try {
        const turns = legalTurns(match.position);
        for (const level of ['Easy', 'Medium', 'Hard'] as const) {
            const action = chooseTurn(match.position, level, 0.5);
            expect(turns).toContainEqual(action);
            const next = playTurn(rules, match, { id: 'race', revision: 0, seat: 0, action: action! });
            expect(isPosition(next.position, next.history)).toBe(true);
        }
    }
    finally {
        vi.unstubAllGlobals();
    }
});
