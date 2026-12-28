import { Chess } from '@weshell/xiangqi.js';
import { expect, it } from 'vitest';

import { resolveOutcome, type Adjudication } from '../../src/xiangqi/adjudication.ts';
import { toPosition, xiangqi } from '../../src/xiangqi/xiangqi.ts';

const clocks = {
    origins: {},
    forcing: true,
    effective: [0, 0],
    quietPlies: 40,
    plies: 40
} as const;

it('counts a single chariot’s checks even after a different chariot checked first', () => {
    let position = toPosition(new Chess('4k4/R8/3R5/9/9/9/9/9/9/5K3 w - - 0 1'));
    const opening = 'a8a9 e9e8 ' + 'd7e7 e8d8 e7d7 d8e8 '.repeat(3);
    for (const action of opening.trim().split(' ')) {
        const next = xiangqi.apply(position, action);
        expect(next.left, action).toBeUndefined();
        position = next.right!;
        expect(position.result).toBeUndefined();
    }
    expect.soft(xiangqi.apply(position, 'd7e7').right?.result).toEqual({ winner: 1, reason: 'Perpetual check' });

    const chase = { target: 'a8', attackers: ['i9'], count: 7, check: false } as const;
    const reply: Adjudication = { ...position.adjudication, streaks: [position.adjudication.streaks[0], [chase]] };
    expect.soft(resolveOutcome(reply, 0)).toBeUndefined();
    const counter = xiangqi.apply({ ...position, adjudication: reply }, 'd7e7');
    expect(counter.right?.result).toEqual({ winner: 1, reason: 'Perpetual check' });
});

it('counts the thirteenth check by a pair even when an earlier check involved a third piece', () => {
    const position = toPosition(new Chess('4k4/9/3R5/9/9/9/9/9/9/5K3 w - - 0 1'));
    const trio = { target: 'e9', attackers: ['a0', 'b0', 'd7'], count: 13, check: true } as const;
    const pair = { ...trio, attackers: ['b0', 'd7'], count: 12 } as const;
    const adjudication: Adjudication = { ...position.adjudication, streaks: [[trio, pair], []] };
    expect(xiangqi.apply({ ...position, adjudication }, 'd7e7').right?.result).toEqual({
        winner: 1,
        reason: 'Perpetual check'
    });
});

it('allows twelve consecutive threats by two pieces and eighteen by three', () => {
    for (const [attackers, count] of [[['a0', 'b0'], 12], [['a0', 'b0', 'a2'], 18]] as const) {
        const attack = { target: 'e9', attackers, count, check: true } as const;
        const state: Adjudication = { ...clocks, streaks: [[attack], []] };
        expect(resolveOutcome(state, 1)).toBeUndefined();
        const next = { ...attack, count: count + 1 };
        expect(resolveOutcome({ ...state, streaks: [[next], []] }, 1)).toEqual({ winner: 1, reason: 'Perpetual check' });
    }
});

it('allows a simultaneous reply at the limit, draws equal offences and penalizes check over chase', () => {
    const check = { target: 'e9', attackers: ['a0'], count: 7, check: true } as const;
    const chase = { target: 'h0', attackers: ['i9'], count: 7, check: false } as const;
    const pending: Adjudication = { ...clocks, streaks: [[check], [{ ...chase, count: 6 }]] };
    expect(resolveOutcome(pending, 1)).toBeUndefined();
    expect(resolveOutcome({ ...pending, streaks: [[check], [chase]] }, 0)).toEqual({ winner: 1, reason: 'Perpetual check' });
    expect(resolveOutcome({ ...pending, streaks: [[check], []] }, 0)).toEqual({ winner: 1, reason: 'Perpetual check' });
    const counter = { ...chase, check: true, target: 'e0' } as const;
    expect(resolveOutcome({ ...pending, streaks: [[check], [counter]] }, 0)).toEqual({ winner: 'draw', reason: 'Mutual perpetual check' });
    const pursuit = { ...check, check: false, target: 'h9' } as const;
    expect(resolveOutcome({ ...pending, streaks: [[pursuit], [chase]] }, 0)).toEqual({ winner: 'draw', reason: 'Mutual perpetual chase' });
});
