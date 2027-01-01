import { expect, test } from 'vitest';

import type { Roster } from '../../server/tournament/compute-roster.ts';
import {
    computeCup,
    createCup,
    toCupView,
    type Cup,
    type CupAccess
} from '../../server/tournament/cup.ts';
import type { CupCommand } from '../../src/tournament/cup.ts';

const roster: Roster = {
    format: 'knockout',
    mixedGames: false,
    title: 'Cup',
    revision: 12,
    nextId: 5,
    entrants: ['alice', 'ben', null, null].map((owner, index) => ({
        id: index + 1,
        name: 'Private ' + index,
        publicName: false,
        owner,
        present: true,
        claimant: null
    }))
};
const host: CupAccess = {
    actor: { organizer: true, principalId: 'host', station: null },
    roster,
    stations: [1],
    online: () => true
};
const alice: CupAccess = { ...host, actor: { organizer: false, principalId: 'alice', station: null } };
const ben: CupAccess = { ...host, actor: { ...alice.actor, principalId: 'ben' } };
const station: CupAccess = { ...host, actor: { organizer: false, principalId: null, station: 1 } };
const phones = { type: 'call', slot: 1, attempt: 1, station: null } as const;
const tablet = { type: 'call', slot: 2, attempt: 1, station: 1 } as const;

function apply(cup: Cup, command: CupCommand, access: CupAccess) {
    const result = computeCup(cup, command, access);
    expect(result.left).toBeUndefined();
    return result.right!;
}

function playTurns(cup: Cup, slot: number, actions: readonly (number | string[])[]) {
    const assignment = cup.assignments.find((match) => match.slot === slot)!;
    const { attempt, play } = assignment;
    if (!play) {
        throw new Error('Missing digital game');
    }
    let current = cup;
    for (const [index, action] of actions.entries()) {
        const revision = play.match.revision + index;
        const seat = revision % 2 === 0 ? 0 : 1;
        current = apply(current, {
            type: 'turn',
            slot,
            attempt,
            seat,
            id: play.match.id,
            revision,
            action
        }, assignment.station ? station : seat === 0 ? alice : ben);
    }
    return current;
}

test('a host can lock only a complete, checked-in draw with no unconfirmed phone claims', () => {
    expect(createCup(roster, 'checkers', 1).right?.draw.matches).toHaveLength(3);
    for (const change of [{ present: false }, { claimant: 'cam' }]) {
        const entrants = roster.entrants.with(3, { ...roster.entrants[3], ...change });
        expect(createCup({ ...roster, entrants }, 'checkers', 2).left).toEqual(expect.any(String));
    }
    expect(createCup(roster, 'battleship', 1).left).toEqual(expect.any(String));
    expect(createCup(roster, 'checkers', 3).left).toEqual(expect.any(String));
    expect(createCup({ ...roster, entrants: [] }, 'checkers', 1).left).toEqual(expect.any(String));
});

test('only the organizer assigns ready matches to free tables with suitable equipment', () => {
    const cup = createCup(roster, 'checkers', 2).right!;
    expect(computeCup(cup, phones, alice).left).toEqual(expect.any(String));
    expect(computeCup(cup, { ...phones, slot: 3 }, host).left).toEqual(expect.any(String));
    expect(computeCup(cup, { ...tablet, station: null }, host).left).toEqual(expect.any(String));
    expect(computeCup(cup, { ...tablet, station: 2 }, host).left).toEqual(expect.any(String));
    const called = apply(cup, tablet, host);
    expect(computeCup(called, tablet, host).left).toEqual(expect.any(String));
    expect(computeCup(called, { ...phones, station: 1 }, host).left).toEqual(expect.any(String));
    const full = apply(called, phones, host);
    expect(full.assignments.map(({ table, slot }) => [table, slot])).toEqual([[1, 2], [2, 1]]);
    const one = apply(createCup(roster, 'checkers', 1).right!, tablet, host);
    expect(computeCup(one, phones, host).left).toEqual(expect.any(String));
});

test('a paired station controls only its assignment and cannot act again after reassignment', () => {
    const cup = createCup(roster, 'checkers', 2).right!;
    const called = apply(cup, tablet, host);
    const ready = { type: 'ready', slot: 2, attempt: 1, seat: 0 } as const;
    expect(computeCup(called, ready, host).left).toEqual(expect.any(String));
    expect(computeCup(called, ready, { ...station, stations: [] }).left).toEqual(expect.any(String));
    const waiting = apply(called, ready, station);
    const again = apply(waiting, ready, station);
    expect(toCupView(again, station).assignments[0].ready).toEqual([0]);
    expect(toCupView(again, station).assignments[0].view.match).toBeUndefined();
    const started = apply(again, { ...ready, seat: 1 }, station);
    const cancel = { type: 'reschedule', slot: 2, attempt: 1 } as const;
    expect(computeCup(started, cancel, station).left).toEqual(expect.any(String));
    const released = apply(started, cancel, host);
    expect(released.assignments).toHaveLength(0);
    expect(released.draw.matches[1]).toMatchObject({ attempt: 2, winner: null });
    expect(computeCup(released, tablet, host).left).toEqual(expect.any(String));
    const next = apply(released, { ...tablet, station: 2, attempt: 2 }, { ...host, stations: [1, 2] });
    expect(computeCup(next, { ...ready, attempt: 2 }, station).left).toEqual(expect.any(String));
    expect(computeCup(next, cancel, host).left).toEqual(expect.any(String));
});

test('phone seats require their own confirmation and current assignment, turn and revision', () => {
    const called = apply(createCup(roster, 'four-in-a-row', 1).right!, phones, host);
    const ready = { type: 'ready', slot: 1, attempt: 1, seat: 0 } as const;
    expect(computeCup(called, ready, ben).left).toEqual(expect.any(String));
    const waiting = apply(called, ready, alice);
    const move = {
        type: 'turn',
        slot: 1,
        attempt: 1,
        seat: 0,
        id: waiting.assignments[0].play!.match.id,
        revision: 0,
        action: 2
    } as const;
    expect(computeCup(waiting, move, alice).left).toEqual(expect.any(String));
    const live = apply(waiting, { ...ready, seat: 1 }, ben);
    expect(toCupView(live, ben).assignments[0]).toMatchObject({ allowed: [1], view: { seat: 1 } });
    expect(toCupView(live, host).assignments[0]).toMatchObject({ allowed: [], view: { seat: null } });
    expect(computeCup(live, move, host).left).toEqual(expect.any(String));
    expect(computeCup(live, move, station).left).toEqual(expect.any(String));
    expect(computeCup(live, { ...move, seat: 1 }, ben).left).toEqual(expect.any(String));
    for (const change of [{ id: 'other' }, { attempt: 2 }, { action: 8 }, { action: 'win' }]) {
        expect(computeCup(live, { ...move, ...change }, alice).left).toEqual(expect.any(String));
    }
    const lost = { ...alice, online: (id: string | number) => id !== 'ben' };
    expect(toCupView(live, lost).assignments[0].view.paused).toBe(true);
    expect(computeCup(live, move, lost).left).toEqual(expect.any(String));
    const updated = apply(live, move, alice);
    expect(computeCup(updated, { ...move, seat: 1 }, ben).left).toEqual(expect.any(String));
    expect(toCupView(updated, alice).assignments[0].view.match?.revision).toBe(1);
});

test('two simultaneous tables finish in either order and a shared final crowns the right player once', () => {
    const cup = createCup(roster, 'four-in-a-row', 2).right!;
    let live = apply(apply(cup, phones, host), tablet, host);
    for (const seat of [0, 1] as const) {
        live = apply(live, { type: 'ready', slot: 1, attempt: 1, seat }, seat === 0 ? alice : ben);
        live = apply(live, { type: 'ready', slot: 2, attempt: 1, seat }, station);
    }
    const screen = toCupView(live, station);
    expect(screen.assignments[1]).toMatchObject({ allowed: [0, 1], view: { seat: 0 } });
    expect(JSON.stringify(screen)).not.toMatch(/alice|ben|Private/);
    expect(toCupView(live, { ...host, online: (id) => id !== 1 }).assignments[1].view.paused).toBe(true);
    const goldWins = [6, 0, 6, 1, 5, 2, 5, 3];
    const redWins = [0, 6, 1, 6, 2, 6, 3];
    const first = playTurns(live, 2, goldWins);
    const both = playTurns(first, 1, redWins);
    expect(both).toEqual(playTurns(playTurns(live, 1, redWins), 2, goldWins));
    expect(toCupView(both, host).finishes).toMatchObject([{ slot: 1 }, { slot: 2 }]);
    expect(both.draw.matches[2].players).toEqual([1, 4]);
    expect(computeCup(both, phones, host).left).toEqual(expect.any(String));
    const called = apply(both, { ...tablet, slot: 3 }, host);
    expect(toCupView(called, host).finishes).toEqual([]);
    const ready = { type: 'ready', slot: 3, attempt: 1, seat: 0 } as const;
    expect(computeCup(called, ready, alice).left).toEqual(expect.any(String));
    const final = apply(apply(called, ready, station), { ...ready, seat: 1 }, station);
    const close = playTurns(final, 3, [0, 6, 1, 6, 2, 6]);
    const last = { type: 'turn', slot: 3, attempt: 1, seat: 0, id: close.assignments[0].play!.match.id, revision: 6, action: 3 } as const;
    const finished = apply(close, last, station);
    expect(finished.draw.champion).toBe(1);
    expect(finished.assignments).toHaveLength(0);
    expect(computeCup(finished, last, station).left).toEqual(expect.any(String));
});

const promotions =
    'g3-f4 b6-c5 c3-b4 f6-e5 h2-g3 a7-b6 d2-c3 b8-a7 c3-d4 e5-c3 b2-d4 d6-e5 b4-d6-b8 e5-c3 e1-d2 c3-e1 g3-h4 e1-g3-e5 g1-h2 b6-a5 a1-b2 h6-g5 h4-f6 e7-g5 e3-d4 e5-c3-a1 h2-g3 a7-b6';
const cycle = 'b8-c7 a1-b2 c7-b8 b2-a1';

test.each(
    [
        {
            game: 'four-in-a-row',
            actions: Array.from('342213236153665165335610651521020040404424', Number),
            reason: 'Full board'
        },
        {
            game: 'checkers',
            actions: [promotions, cycle, cycle].join(' ').split(' ').map((path) => path.split('-')),
            reason: 'Position repeated three times.'
        }
    ] as const
)('a $game draw stays public until the replay swaps seats and clears the table', ({ game, actions, reason }) => {
    const called = apply(createCup(roster, game, 1).right!, tablet, host);
    const ready = { type: 'ready', slot: 2, attempt: 1, seat: 0 } as const;
    const live = apply(apply(called, ready, station), { ...ready, seat: 1 }, station);
    const draw = playTurns(live, 2, actions);
    expect(draw.assignments).toHaveLength(0);
    expect(draw.draw.matches[1]).toMatchObject({ attempt: 2, players: [4, 3], winner: null });
    const result = { winner: 'draw', reason };
    const finishes = toCupView(draw, station).finishes;
    expect(finishes).toMatchObject([{
        players: [3, 4],
        allowed: [],
        view: { game, seat: null, match: { revision: actions.length, result, position: { result } } }
    }]);
    expect(finishes[0]).not.toHaveProperty('play');
    const retry = apply(draw, { ...tablet, attempt: 2 }, host);
    expect(toCupView(retry, station).finishes).toEqual([]);
    expect(retry.assignments[0].ready).toEqual([]);
    expect(retry.assignments[0].play!.match.id).not.toEqual(live.assignments[0].play!.match.id);
});
