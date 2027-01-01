import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    assert,
    expect,
    test,
    vi
} from 'vitest';

import { openTableSnapshots } from '../../server/persistence/open-table-snapshots.ts';
import { createRoundMatch } from '../../server/round-match.ts';
import type { Assignment, Cup } from '../../server/tournament/cup.ts';
import { decodeTournamentSnapshot } from '../../server/tournament/decode-tournament-snapshot.ts';
import { TournamentJournal } from '../../server/tournament/tournament-journal.ts';
import { definitionFor } from '../../src/go/go.ts';
import { createMatch, playTurn } from '../../src/table-match.ts';
import { openTable } from '../game-night/round-table.ts';

const storage = { game: 'four-in-a-row' as const, tableCount: 2, lobbyId: 'night', closesAt: 1234 };

function savedTournament() {
    const entrants = [1, 2, 3, 4].map((id) => ({ id, name: 'Guest ' + id, publicName: false, present: true, owner: null, claimant: null }));
    const draw = {
        format: 'knockout',
        champion: null,
        matches: [
            { slot: 1, attempt: 1, round: 'Semifinal', players: [1, 2], sources: null, winner: null, drawn: false, evidence: null },
            { slot: 2, attempt: 1, round: 'Semifinal', players: [3, 4], sources: null, winner: null, drawn: false, evidence: null },
            { slot: 3, attempt: 1, round: 'Final', players: [null, null], sources: [1, 2], winner: null, drawn: false, evidence: null }
        ]
    } as const;
    const match = { id: '6/1/1', revision: 1, history: ['1'], position: { side: 1, columns: [[0], [], [], [], [], [], []] } };
    const assignment = {
        physical: null,
        slot: 1,
        attempt: 1,
        table: 1,
        station: 1,
        players: [1, 2],
        ready: [0, 1] as const,
        play: { game: 'four-in-a-row', match }
    };
    return {
        roster: { format: 'knockout' as const, mixedGames: false, title: 'Friday', revision: 10, nextId: 5, entrants },
        cup: { mixedGames: false, game: 'four-in-a-row', tableCount: 2, draw, assignments: [assignment] }
    };
}

function createLongGoMatch(id: string, stride: number) {
    const rules = definitionFor('go-19').rules(2);
    let match = createMatch(rules, id);
    // Sweep the board twice, revisiting captured points and skipping illegal placements.
    for (let step = 0; step < 2 * 361 && match.revision < 450; step++) {
        const action = step * stride % 361;
        match = playTurn(rules, match, { id, action, revision: match.revision, seat: match.position.side });
    }
    expect(match.revision).toBe(450);
    return match;
}

test('two full-length 19×19 phone games recover distinct superko histories and continue independently', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'table-go-'));
    const store = await openTableSnapshots(directory);
    const closesAt = Date.now() + 60000;
    try {
        const game = 'go-19';
        const saved = savedTournament();
        const owners = ['organizer', 'visitor', 'player-a', 'player-b'];
        const entrants = saved.roster.entrants.map((entrant, index) => ({ ...entrant, owner: owners[index] }));
        const roster = { ...saved.roster, entrants, revision: 912 };
        const matches = [createLongGoMatch('6/1/1', 3), createLongGoMatch('7/2/1', 17)];
        expect(matches[0].position.history).not.toEqual(matches[1].position.history);
        const assignments = matches.map((match, index): Assignment => ({
            ...saved.cup.assignments[0],
            slot: index + 1,
            table: index + 1,
            station: null,
            players: index === 0 ? [1, 2] : [3, 4],
            play: { game, match }
        }));
        const cup: Cup = { ...saved.cup, game, assignments };
        const journal = new TournamentJournal({ ...storage, game, closesAt, snapshots: async () => store });
        await journal.run({ recover: () => {}, snapshot: () => ({ roster, cup }) }, () => true);

        const { event, tournament } = await openTable(game, { closesAt, snapshots: async () => store });
        const view = event.view.bind(event);
        using courts = vi.spyOn(event, 'view').mockImplementation((principalId) => {
            const current = view(principalId);
            const [court] = current.courts;
            return { ...current, courts: [court, { ...court, groupId: 'second' }] };
        });
        const recovered = await tournament(owners[0], 0, { type: 'read' });
        const boards = matches.map(({ id, revision, history, position }) => ({
            view: { game, match: { id, revision, history, position } }
        }));
        expect(recovered).toMatchObject({ view: { cup: { game, assignments: boards } } });
        for (const [index, match] of matches.entries()) {
            const slot = index + 1;
            await tournament(owners[index * 2 + 1], 0, { type: 'read' });
            const turn = { type: 'turn', slot, attempt: 1, id: match.id, seat: 0, revision: match.revision, action: 'pass' };
            expect(await tournament(owners[index * 2], 0, turn)).toMatchObject({ error: null });
        }
        const persisted = await store.read('night', closesAt);
        assert(persisted);
        const restored = decodeTournamentSnapshot(JSON.parse(persisted.value), { ...storage, game, closesAt });
        expect(restored.cup?.assignments).toMatchObject(matches.map(({ position }) => ({
            play: { game, match: { revision: 451, position: { ...position, side: 1, passes: 1 } } }
        })));
    }
    finally {
        await store.close();
        await rm(directory, { recursive: true, force: true });
    }
}, 20000);

test('recovery rejects impossible advancement, wrong event settings, and invalid seats or game state before display', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'table-journal-'));
    const store = await openTableSnapshots(directory);
    const closesAt = Date.now() + 60000;
    const { roster, cup } = savedTournament();
    const [assignment] = cup.assignments;
    const { play } = assignment;
    const corrupt = [
        { roster, cup: { ...cup, draw: { ...cup.draw, champion: 1 } } },
        {
            roster,
            cup: {
                ...cup,
                assignments: [],
                draw: {
                    ...cup.draw,
                    champion: 1,
                    matches: cup.draw.matches.map((m) => m.slot === 3 ? { ...m, players: [1, 3], winner: 1, evidence: 'digital' } : m)
                }
            }
        },
        { roster, cup: { ...cup, assignments: [{ ...assignment, play: { ...play, match: { ...play.match, id: '6/2/1' } } }] } },
        { roster, cup: { ...cup, game: 'checkers' } },
        { roster, cup: { ...cup, tableCount: 1 } },
        { roster: { ...roster, nextId: 4 }, cup },
        { roster, cup: { ...cup, assignments: [{ ...assignment, players: [3, 4] }] } },
        { roster, cup: { ...cup, assignments: [{ ...assignment, ready: [0, 0] }] } },
        { roster, cup: { ...cup, assignments: [{ ...assignment, play: { ...play, match: { ...play.match, history: ['2'] } } }] } }
    ];
    try {
        for (const [index, snapshot] of [savedTournament(), ...corrupt].entries()) {
            const lobbyId = 'lobby-' + index;
            expect(await store.save({ lobbyId, closesAt, expectedRevision: 0, value: JSON.stringify(snapshot) })).toBe(true);
            const journal = new TournamentJournal({ lobbyId, closesAt, game: 'four-in-a-row', tableCount: 2, snapshots: async () => store });
            const recovered: object[] = [];
            const request = journal.run({
                recover: (state) => {
                    if (state) {
                        recovered.push(state);
                    }
                },
                snapshot: () => undefined
            }, () => true);
            if (index === 0) {
                expect(await request).toBe(true);
                expect(recovered).toEqual([snapshot]);
            }
            else {
                await expect(request).rejects.toThrow(TypeError);
                expect(recovered).toEqual([]);
            }
        }
    }
    finally {
        await store.close();
        await rm(directory, { recursive: true, force: true });
    }
}, 20000);

test('a completed replay with swapped finalists retains the champion', () => {
    const { roster, cup } = savedTournament();
    const [first, second, final] = cup.draw.matches;
    const draw = {
        format: 'knockout',
        champion: 3,
        matches: [
            { ...first, winner: 1, evidence: 'digital' },
            { ...second, winner: 3, evidence: 'digital' },
            { ...final, sources: [2, 1], players: [3, 1], winner: 3, evidence: 'digital', attempt: 3 }
        ]
    };
    const snapshot = { roster: { ...roster, revision: 88 }, cup: { ...cup, draw, assignments: [] } };
    expect(decodeTournamentSnapshot(snapshot, storage)).toEqual(snapshot);
});

test('winner stays restores the defending player and respects a replay with swapped starts', () => {
    const saved = savedTournament();
    const format = 'winner-stays';
    const roster = { ...saved.roster, revision: 40, format };
    const draw = {
        format,
        champion: null,
        matches: [
            { slot: 1, round: 'Challenge 1', sources: null, players: [1, 2], attempt: 1, winner: 2, evidence: 'digital', drawn: false },
            { slot: 2, round: 'Challenge 2', sources: null, players: [3, 2], attempt: 2, winner: 3, evidence: 'digital', drawn: false },
            { slot: 3, round: 'Challenge 3', sources: null, players: [3, 4], attempt: 1, winner: null, drawn: false, evidence: null }
        ]
    };
    const cup = { ...saved.cup, draw, assignments: [] };
    expect(decodeTournamentSnapshot({ roster, cup }, storage)).toEqual({ roster, cup });
    expect(() => decodeTournamentSnapshot({ roster: { ...roster, mixedGames: true }, cup: null }, storage)).toThrow(TypeError);
    draw.matches[2].players = [2, 4];
    expect(() => decodeTournamentSnapshot({ roster, cup }, storage)).toThrow(TypeError);
});

test('a mixed league restores final draws and the scheduled game, without double-booking players or reopening drawn games', () => {
    const saved = savedTournament();
    const format = 'round-robin';
    const roster = { ...saved.roster, revision: 90, format, mixedGames: true };
    const pairs = [[1, 2], [3, 4], [3, 1], [4, 2], [1, 4], [2, 3]];
    const matches = pairs.map((players, index) => ({
        slot: index + 1,
        round: 'Round ' + (1 + Math.floor(index / 2)),
        players,
        attempt: 1,
        sources: null,
        winner: null,
        evidence: index === 0 ? 'digital' : null,
        drawn: index === 0
    }));
    const draw = { format, champion: null, matches, recentResults: [1] };
    const league = { ...saved.cup, mixedGames: true, draw, assignments: [] };
    const finished = matches.map((match) => ({ ...match, evidence: [1, 4, 6].includes(match.slot) ? 'digital' : null, drawn: [1, 4, 6].includes(match.slot) }));
    function restore(recentResults: number[]) {
        const cup = { ...league, draw: { ...draw, matches: finished, recentResults } };
        return decodeTournamentSnapshot({ roster, cup }, storage);
    }
    expect(restore([6, 1])).toMatchObject({ cup: { draw: { recentResults: [6, 1] } } });
    for (const invalid of [[1], [1, 1], [2, 1], [4, 6, 1]]) {
        expect(() => restore(invalid)).toThrow(TypeError);
    }
    const assignment = { physical: null, table: 1, station: 1, slot: 3, attempt: 1, players: [3, 1], ready: [], play: createRoundMatch('checkers', '89/3/1') };
    const cup = { ...saved.cup, mixedGames: true, draw, assignments: [assignment] };
    expect(decodeTournamentSnapshot({ roster, cup }, storage)).toEqual({ roster, cup });
    const drawn = { ...assignment, players: [1, 2], slot: 1, play: createRoundMatch('four-in-a-row', '89/1/1') };
    const duplicate = { ...assignment, table: 2, station: 2, players: [3, 4], slot: 2, play: createRoundMatch('four-in-a-row', '88/2/1') };
    for (const assignments of [[drawn], [assignment, duplicate], [{ ...assignment, play: createRoundMatch('four-in-a-row', '89/3/1') }]]) {
        expect(() => decodeTournamentSnapshot({ roster, cup: { ...cup, assignments } }, storage)).toThrow(TypeError);
    }
});

test('recovery keeps a disputed physical result pending with the original players', () => {
    const { roster, cup } = savedTournament();
    const physical = { reports: [1, 2], needsWitness: true };
    const assignment = { ...cup.assignments[0], station: null, play: null, ready: [], physical };
    const saved = { roster, cup: { ...cup, assignments: [assignment] } };
    expect(decodeTournamentSnapshot(saved, storage)).toEqual(saved);
    physical.reports[1] = 3;
    expect(() => decodeTournamentSnapshot(saved, storage)).toThrow(TypeError);
});
