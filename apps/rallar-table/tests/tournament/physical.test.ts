import { expect, test } from 'vitest';

import {
    computeCup,
    createCup,
    toCupView,
    type CupAccess
} from '../../server/tournament/cup.ts';
import { physicalStatus } from '../../src/tournament/cup.ts';

const call = { type: 'physical', slot: 1, attempt: 1 } as const;
const report = { type: 'report', slot: 1, attempt: 1, seat: 0, outcome: 1 } as const;
const witness = { type: 'witness', slot: 1, attempt: 1 } as const;

function evening(owners: readonly (string | null)[]) {
    const host: CupAccess = {
        roster: {
            format: 'round-robin',
            mixedGames: false,
            title: 'Evening',
            revision: 5,
            nextId: 3,
            entrants: owners.map((owner, index) => ({
                id: index + 1,
                name: 'Player ' + index,
                owner,
                claimant: null,
                publicName: false,
                present: true
            }))
        },
        actor: { principalId: 'host', station: null, organizer: true },
        stations: [],
        online: () => false
    };
    const cup = createCup(host.roster, 'checkers', 1).right!;
    const called = computeCup(cup, call, host).right!;
    const first = { ...host, actor: { principalId: 'alex', organizer: false, station: null } };
    const second = { ...first, actor: { ...first.actor, principalId: 'bea' } };
    return { host, cup, called, first, second };
}

test('personal phones must agree independently and may correct a disputed report', () => {
    const { host, cup, called, first, second } = evening(['alex', 'bea']);
    expect(computeCup(cup, call, first).left).toEqual(expect.any(String));
    expect(toCupView(called, host).assignments[0].allowed).toEqual([]);
    expect(computeCup(called, report, host).left).toEqual(expect.any(String));
    expect(computeCup(called, report, second).left).toEqual(expect.any(String));
    expect(computeCup(called, { ...report, outcome: 9 }, first).left).toEqual(expect.any(String));
    const pending = computeCup(called, report, first).right!;
    expect(physicalStatus(pending.assignments[0].physical!)).toBe('pending');
    const disputed = computeCup(pending, { ...report, seat: 1, outcome: 2 }, second).right!;
    expect(physicalStatus(disputed.assignments[0].physical!)).toBe('disputed');
    expect(computeCup(disputed, witness, host).left).toEqual(expect.any(String));
    const agreed = computeCup(disputed, { ...report, seat: 1 }, second).right!;
    expect(agreed.assignments).toHaveLength(0);
    expect(agreed.draw.matches[0]).toMatchObject({ winner: 1, evidence: 'physical' });
    expect(computeCup(agreed, report, first).left).toEqual(expect.any(String));
});

test('a host records only a manual seat and witnesses matching reports before awarding a draw', () => {
    const { host, called, first } = evening(['alex', null]);
    const table = toCupView(called, host).assignments[0];
    expect(table.allowed).toEqual([1]);
    expect(table.view.match).toBeUndefined();
    expect(table.physical).toEqual({ reports: [null, null], needsWitness: true });
    expect(computeCup(called, report, host).left).toEqual(expect.any(String));
    const pending = computeCup(called, { ...report, outcome: 'draw' }, first).right!;
    expect(computeCup(pending, witness, host).left).toEqual(expect.any(String));
    const disputed = computeCup(pending, { ...report, seat: 1 }, host).right!;
    expect(computeCup(disputed, witness, host).left).toEqual(expect.any(String));
    const agreed = computeCup(disputed, { ...report, seat: 1, outcome: 'draw' }, host).right!;
    expect(physicalStatus(agreed.assignments[0].physical!)).toBe('agreed');
    expect(computeCup(agreed, witness, first).left).toEqual(expect.any(String));
    expect(computeCup(agreed, witness, host).right?.draw.matches[0]).toMatchObject({ drawn: true, evidence: 'physical' });
});

test('two manual players can finish without equipment, while a station cannot impersonate either', () => {
    const { host, called } = evening([null, null]);
    expect(toCupView(called, host).assignments[0].allowed).toEqual([0, 1]);
    const station: CupAccess = { ...host, actor: { principalId: null, station: 1, organizer: false } };
    expect(computeCup(called, report, station).left).toEqual(expect.any(String));
    const one = computeCup(called, report, host).right!;
    const both = computeCup(one, { ...report, seat: 1 }, host).right!;
    expect(both.draw.champion).toBeNull();
    expect(computeCup(both, witness, host).right?.draw.champion).toBe(1);
});

test('digital moves and physical reports cannot cross assignment or replay boundaries', () => {
    const { host, cup, called, first } = evening(['alex', 'bea']);
    const digital = computeCup(cup, { ...call, type: 'call', station: null }, host).right!;
    expect(computeCup(digital, report, first).left).toEqual(expect.any(String));
    expect(computeCup(digital, witness, host).left).toEqual(expect.any(String));
    expect(computeCup(called, { ...call, type: 'ready', seat: 0 }, first).left).toEqual(expect.any(String));
    const played = computeCup(called, report, first).right!;
    const reset = computeCup(played, { ...call, type: 'reschedule' }, host).right!;
    const retried = computeCup(reset, { ...call, attempt: 2 }, host).right!;
    expect(computeCup(retried, report, first).left).toEqual(expect.any(String));
    expect(retried.assignments[0].physical?.reports).toEqual([null, null]);
});
