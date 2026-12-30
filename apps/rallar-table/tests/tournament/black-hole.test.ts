import {
    assert,
    expect,
    test
} from 'vitest';

import { computeCup, toCupView, type CupAccess } from '../../server/tournament/cup.ts';
import { decodeTournamentSnapshot } from '../../server/tournament/decode-tournament-snapshot.ts';
import { toTournamentView } from '../../server/tournament/to-tournament-view.ts';
import { estimateFinish } from '../../src/tournament/estimate-finish.ts';

const storage = { game: 'black-hole', lobbyId: 'cup', closesAt: 100000, tableCount: 1 } as const;

function snapshot(history: readonly string[]) {
    const entrants = [1, 2].map((id) => ({
        id,
        name: 'Player ' + id,
        publicName: false,
        present: true,
        owner: 'owner-' + id,
        claimant: null
    }));
    const roster = { format: 'winner-stays', mixedGames: false, title: 'Cup', revision: 12, nextId: 3, entrants };
    const slot = { slot: 1, attempt: 1, players: [1, 2] };
    const match = { ...slot, round: 'Challenge 1', sources: null, winner: null, drawn: false, evidence: null };
    const draw = { format: 'winner-stays', champion: null, matches: [match] };
    const board = [1, -1, 2, ...Array(18).fill(0)];
    const position = { board, side: 1, next: 2, last: 2 };
    const play = { game: 'black-hole', match: { id: '4/1/1', revision: 3, history, position } };
    const assignment = { ...slot, table: 1, physical: null, station: null, ready: [0, 1], play };
    const cup = { game: 'black-hole', tableCount: 1, mixedGames: false, draw, assignments: [assignment] };
    return { roster, cup };
}

test('Black Hole resumes from the last accepted placement and credits the lower total to the correct phone', () => {
    const saved = snapshot(['Red 1 · A1', 'Blue 1 · B1', 'Red 2 · B2']);
    const restored = decodeTournamentSnapshot(saved, storage);
    expect(restored).toEqual(saved);
    let cup = restored.cup;
    assert(cup);
    const actions = [3, 10, 4, 5, 6, 7, 8, 9, 17, 12, 11, 15, 13, 14, 18, 19, 20];
    for (const [index, action] of actions.entries()) {
        const revision = index + 3;
        const seat = revision % 2 === 0 ? 0 : 1;
        const access: CupAccess = {
            roster: restored.roster,
            actor: { principalId: 'owner-' + (seat + 1), organizer: false, station: null },
            stations: [],
            online: () => true
        };
        const command = { type: 'turn', seat, slot: 1, attempt: 1, id: '4/1/1', revision, action } as const;
        const next = computeCup(cup, command, access);
        assert(next.right);
        cup = next.right;
    }
    expect(cup.assignments).toEqual([]);
    expect(cup.draw).toMatchObject({ champion: 1, matches: [{ winner: 1, evidence: 'digital' }] });
    for (const principalId of ['owner-1', 'owner-2', null]) {
        const view = toCupView(cup, {
            roster: restored.roster,
            actor: { principalId, organizer: false, station: null },
            stations: [],
            online: () => false
        });
        expect(view.finishes).toMatchObject([{
            slot: 1,
            attempt: 1,
            table: 1,
            players: [1, 2],
            allowed: [],
            view: {
                game: 'black-hole',
                seat: null,
                paused: false,
                match: {
                    id: '4/1/1',
                    revision: 20,
                    result: { winner: 0, reason: 'F2 · Red 11 · Blue 13. Lower sum wins.' },
                    position: { board: [1, -1, 2, -2, -3, 4, -4, 5, -5, 6, 3, -7, 7, -8, 9, 8, 0, -6, -9, 10, -10] }
                }
            }
        }]);
    }
    const persisted = JSON.parse(JSON.stringify(cup));
    expect(persisted).toEqual({ ...saved.cup, draw: cup.draw, assignments: [] });
});

test('recovery rejects wrong colour, number, duplicate, malformed and out-of-board Black Hole moves', () => {
    for (const move of ['Blue 2 · B2', 'Red 4 · B2', 'Red 2 · B1', 'B2', 'Red 2 · G1']) {
        const saved = snapshot(['Red 1 · A1', 'Blue 1 · B1', move]);
        expect(() => decodeTournamentSnapshot(saved, storage)).toThrow(TypeError);
    }
});

test('a full round robin books ten minutes per Black Hole game and fifteen for Checkers', () => {
    const entrants = [1, 2, 3, 4].map((id) => ({
        id,
        name: 'Player ' + id,
        publicName: true,
        present: true,
        owner: 'owner-' + id,
        claimant: null
    }));
    const access: CupAccess = {
        roster: { entrants, nextId: 5, format: 'round-robin', title: 'League', revision: 6, mixedGames: true },
        actor: { principalId: 'host', organizer: true, station: null },
        stations: [],
        online: () => true
    };
    const view = toTournamentView(access, null, {
        game: 'black-hole',
        tableCount: 1,
        mode: 'auto',
        showingInvitation: false
    });
    expect(estimateFinish(view)).toContain('about 70 minutes from start at 10 or 15');
});
