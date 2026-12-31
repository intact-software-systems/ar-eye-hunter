import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
    assert,
    expect,
    test,
    vi
} from 'vitest';

import {
    computeCup,
    createCup,
    toCupView,
    type CupAccess
} from '../../server/tournament/cup.ts';
import { decodeTournamentSnapshot } from '../../server/tournament/decode-tournament-snapshot.ts';
import { RoundBoard } from '../../src/game-night/round-table.tsx';

const entrants = [1, 2, 3, 4].map((id) => ({
    id,
    name: 'Player ' + id,
    publicName: false,
    present: true,
    owner: 'owner-' + id,
    claimant: null
}));
const roster = { format: 'winner-stays', mixedGames: false, title: 'Cup', revision: 300, nextId: 3, entrants: entrants.slice(0, 2) } as const;
const access: CupAccess = {
    roster,
    actor: { principalId: 'owner-1', organizer: false, station: null },
    stations: [],
    online: () => true
};
const slot = { slot: 1, attempt: 1, players: [1, 2] };
const match = { ...slot, round: 'Challenge 1', sources: null, winner: null, drawn: false, evidence: null };
const draw = { format: 'winner-stays', champion: null, matches: [match] };
const storage = { game: 'sugoroku', lobbyId: 'cup', closesAt: 100000, tableCount: 1 } as const;

test('replays the route history, resumes the pending die and broadcasts the winning board', () => {
    using dice = vi.spyOn(crypto, 'getRandomValues').mockImplementation((bytes) => {
        assert(bytes instanceof Uint8Array);
        bytes.fill(5);
        return bytes;
    });
    const { game } = storage;
    const history = ['Red rolled 6', 'Red took River → 6', 'Blue rolled 3'];
    const position = { side: 1, stops: [6, 0], die: 3, choosing: true, last: 6, resting: [false, false] };
    const play = { game, match: { id: '4/1/1', revision: 3, history, position } };
    const assignment = { ...slot, table: 1, physical: null, station: null, ready: [0, 1], play };
    const saved = { roster, cup: { game, tableCount: 1, mixedGames: false, draw, assignments: [assignment] } };
    let { cup } = decodeTournamentSnapshot(saved, storage);
    assert(cup);
    expect(cup).toEqual(saved.cup);
    for (const invalid of ['Blue rolled 7', 'Red rolled 3', 'Blue took Ridge → 5', 'Blue rolled 03']) {
        history[2] = invalid;
        expect(() => decodeTournamentSnapshot(saved, storage)).toThrow(TypeError);
    }
    history[2] = 'Blue rolled 3';
    for (let revision = 3; revision < 20 && cup.assignments.length; revision++) {
        const seat = cup.assignments[0].play!.match.position.side;
        const command = { type: 'turn', slot: 1, attempt: 1, id: '4/1/1', revision, seat, action: revision % 2 ? 'river' : 'roll' } as const;
        const actor = { ...access.actor, principalId: 'owner-' + (seat + 1) };
        const next = computeCup(cup, command, { ...access, actor });
        assert(next.right);
        cup = next.right;
    }
    expect(cup.draw.champion).toBe(1);
    expect(cup.assignments).toEqual([]);
    const { finishes } = toCupView(cup, access);
    expect(finishes).toMatchObject([{ allowed: [], view: { seat: null, match: { position: { stops: [24, 15] }, result: { winner: 0 } } } }]);
    const tv = renderToStaticMarkup(createElement(RoundBoard, { view: finishes[0].view, ended: true }));
    expect(tv).toContain('Red reached the Summit.');
    expect(JSON.parse(JSON.stringify(cup))).toEqual({ game, draw: cup.draw, tableCount: 1, mixedGames: false, assignments: [] });
});

test('swaps a drawn physical knockout pairing and starts a fresh journey with both Ready signals', () => {
    const knockout = { ...roster, format: 'knockout', entrants, nextId: 5 } as const;
    const organizer = { ...access, roster: knockout, actor: { ...access.actor, organizer: true } };
    const cup = createCup(knockout, 'sugoroku', 2).right!;
    const physical = computeCup(cup, { type: 'physical', slot: 1, attempt: 1 }, organizer).right!;
    const draw = { type: 'report', slot: 1, attempt: 1, outcome: 'draw' } as const;
    const first = computeCup(physical, { ...draw, seat: 0 }, organizer).right!;
    const opponent = { ...organizer, actor: { ...access.actor, principalId: 'owner-2' } };
    const replay = computeCup(first, { ...draw, seat: 1 }, opponent).right!;
    expect(replay.draw.matches[0]).toMatchObject({ players: [2, 1], attempt: 2 });
    const called = computeCup(replay, { type: 'call', slot: 1, attempt: 2, station: null }, organizer).right!;
    const ready = { type: 'ready', slot: 1, attempt: 2 } as const;
    const waiting = computeCup(called, { ...ready, seat: 0 }, opponent).right!;
    expect(toCupView(waiting, organizer).assignments[0].view.match).toBeUndefined();
    const playing = computeCup(waiting, { ...ready, seat: 1 }, organizer).right!;
    expect(toCupView(playing, opponent).assignments[0].view).toMatchObject({
        seat: 0,
        game: 'sugoroku',
        match: { revision: 0, position: { side: 0, stops: [0, 0] } }
    });
});
