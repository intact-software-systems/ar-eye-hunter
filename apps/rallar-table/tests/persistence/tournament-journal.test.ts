import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';

import { openTableSnapshots } from '../../server/persistence/open-table-snapshots.ts';
import { decodeTournamentSnapshot } from '../../server/tournament/decode-tournament-snapshot.ts';
import { TournamentJournal } from '../../server/tournament/tournament-journal.ts';

function savedTournament() {
    const entrants = [1, 2, 3, 4].map((id) => ({ id, name: 'Guest ' + id, publicName: false, present: true, owner: null, claimant: null }));
    const draw = {
        champion: null,
        matches: [
            { slot: 1, attempt: 1, round: 'Semifinal', players: [1, 2], sources: null, winner: null },
            { slot: 2, attempt: 1, round: 'Semifinal', players: [3, 4], sources: null, winner: null },
            { slot: 3, attempt: 1, round: 'Final', players: [null, null], sources: [1, 2], winner: null }
        ]
    };
    const match = { id: '6/1/1', revision: 1, history: ['1'], position: { side: 1, columns: [[0], [], [], [], [], [], []] } };
    const assignment = { slot: 1, attempt: 1, table: 1, station: 1, players: [1, 2], ready: [0, 1], play: { game: 'four-in-a-row', match } };
    return { roster: { title: 'Friday', revision: 10, nextId: 5, entrants }, cup: { game: 'four-in-a-row', tableCount: 2, draw, assignments: [assignment] } };
}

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
                draw: { ...cup.draw, champion: 1, matches: cup.draw.matches.map((m) => m.slot === 3 ? { ...m, players: [1, 3], winner: 1 } : m) }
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
        champion: 3,
        matches: [
            { ...first, winner: 1 },
            { ...second, winner: 3 },
            { ...final, sources: [2, 1], players: [3, 1], winner: 3, attempt: 3 }
        ]
    };
    const snapshot = { roster: { ...roster, revision: 88 }, cup: { ...cup, draw, assignments: [] } };
    const storage = { game: 'four-in-a-row' as const, tableCount: 2, lobbyId: 'night', closesAt: 1234 };
    expect(decodeTournamentSnapshot(snapshot, storage)).toEqual(snapshot);
});
