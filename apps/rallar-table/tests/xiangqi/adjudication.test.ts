import { expect, it } from 'vitest';

import { resolveOutcome, type Adjudication } from '../../src/xiangqi/adjudication.ts';

const clocks = {
    origins: {},
    forcing: true,
    effective: [0, 0],
    quietPlies: 40,
    plies: 40
} as const;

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
