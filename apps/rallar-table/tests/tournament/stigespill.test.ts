import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
    assert,
    expect,
    test,
    vi
} from 'vitest';

import { computeRoundTurn, toVisibleMatch } from '../../server/round-match.ts';
import { computeCup, toCupView, type CupAccess } from '../../server/tournament/cup.ts';
import { decodeTournamentSnapshot } from '../../server/tournament/decode-tournament-snapshot.ts';
import { toTournamentView } from '../../server/tournament/to-tournament-view.ts';
import { RoundBoard } from '../../src/game-night/round-table.tsx';
import { estimateFinish } from '../../src/tournament/estimate-finish.ts';
import { GameBoard } from '../../src/tournament/game-board.tsx';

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
const storage = { game: 'stigespill-tactical', lobbyId: 'cup', closesAt: 100000, tableCount: 1 } as const;

function snapshot(game: 'stigespill' | 'stigespill-tactical', history: readonly string[], position: object) {
    const play = { game, match: { id: '4/1/1', revision: history.length, history, position } };
    const assignment = { ...slot, table: 1, physical: null, station: null, ready: [0, 1], play };
    const cup = { game, tableCount: 1, mixedGames: false, draw, assignments: [assignment] };
    return { roster, cup };
}

test('Tactical restores a pending choice without drawing again and checks each accepted history entry', () => {
    const history = ['Red rolled 3', 'Red pawn 2 · 0 → 3 ↑ 23', 'Blue rolled 5'];
    const position = { side: 1, pawns: [[0, 23], [0, 0]], choosing: true, die: 5, last: 23 };
    const saved = snapshot(storage.game, history, position);
    const restored = decodeTournamentSnapshot(saved, storage);
    expect(restored).toEqual(saved);
    assert(restored.cup);
    const command = { type: 'turn', slot: 1, attempt: 1, seat: 1, id: '4/1/1', revision: 3, action: 0 } as const;
    const blue = { ...access, actor: { ...access.actor, principalId: 'owner-2' } };
    const moved = computeCup(restored.cup, command, blue);
    expect(moved.right?.assignments[0].play?.match.position).toMatchObject({ side: 0, pawns: [[0, 23], [5, 0]], die: 5, choosing: false });
    for (const move of ['Red rolled 0', 'Red rolled 7', 'Red rolled 03', 'Blue rolled 3', 'Red rolled 3 · Pass']) {
        expect(() => decodeTournamentSnapshot(snapshot(storage.game, history.with(0, move), position), storage)).toThrow(TypeError);
    }
    const invalidDie = snapshot(storage.game, ['Red rolled 7'], { side: 0, pawns: [[0, 0], [0, 0]], choosing: true, die: 7 });
    expect(() => decodeTournamentSnapshot(invalidDie, storage)).toThrow(TypeError);
    const inconsistent = snapshot(storage.game, history, { ...position, die: 6 });
    expect(() => decodeTournamentSnapshot(inconsistent, storage)).toThrow(TypeError);
});

for (const [game, minutes] of [['stigespill', 70], ['stigespill-tactical', 110]] as const) {
    test(game + ' alternates with Checkers and estimates a four-player league', () => {
        const league = { ...roster, format: 'round-robin', entrants, nextId: 5, mixedGames: true } as const;
        const view = toTournamentView({ ...access, roster: league }, null, { game, tableCount: 1, mode: 'auto', showingInvitation: false });
        expect(estimateFinish(view)).toContain('about ' + minutes + ' minutes');
    });

    test(game + ' replays rolls through restart and releases a stable public finish without persisting it', () => {
        using dice = vi.spyOn(crypto, 'getRandomValues').mockImplementation((bytes) => {
            assert(bytes instanceof Uint8Array);
            bytes.fill(2);
            return bytes;
        });
        const tactical = game === 'stigespill-tactical';
        const position = { side: 0, pawns: tactical ? [[0, 0], [0, 0]] : [[0], [0]], die: 0, choosing: false };
        let cup = decodeTournamentSnapshot(snapshot(game, [], position), { ...storage, game }).cup;
        assert(cup);
        for (let revision = 0; revision < 400 && cup.assignments.length; revision++) {
            const play = cup.assignments[0].play;
            assert(play && (play.game === 'stigespill' || play.game === 'stigespill-tactical'));
            const { side, choosing, pawns } = play.match.position;
            const action = choosing ? (pawns[side][0] === 100 ? 1 : 0) : -1;
            const command = { type: 'turn', slot: 1, attempt: 1, seat: side, id: '4/1/1', revision, action } as const;
            const actor = { ...access.actor, principalId: 'owner-' + (side + 1) };
            const next = computeCup(cup, command, { ...access, actor });
            assert(next.right);
            cup = next.right;
            if (revision === 15) {
                const saved = JSON.parse(JSON.stringify({ roster, cup }));
                cup = decodeTournamentSnapshot(saved, { ...storage, game }).cup;
                assert(cup);
                expect(cup).toEqual(saved.cup);
            }
        }
        expect(cup.draw.champion).toBe(1);
        expect(cup.assignments).toEqual([]);
        const { finishes } = toCupView(cup, access);
        expect(finishes).toMatchObject([{
            allowed: [],
            view: { game, seat: null, match: { result: { winner: 0 }, position: { last: 100 } } }
        }]);
        const finalBoard = renderToStaticMarkup(createElement(RoundBoard, { view: finishes[0].view, ended: true }));
        expect(finalBoard).toContain(tactical ? 'Red brought both pawns to 100.' : 'Red reached 100 exactly.');
        const persisted = JSON.parse(JSON.stringify({ roster, cup }));
        expect(persisted.cup).toEqual({ game, draw: cup.draw, tableCount: 1, mixedGames: false, assignments: [] });
    });
}

test('the station records a forced pass and TV keeps it visible during the next Tactical choice', () => {
    const position = { side: 0, pawns: [[98, 100], [0, 1]], die: 1, last: 1, choosing: false } as const;
    const match = { id: '4/1/1', history: ['Blue rolled 1', 'Blue pawn 2 · 0 → 1'], revision: 2, position };
    const pass = computeRoundTurn({ game: storage.game, match }, { id: match.id, revision: 2, seat: 0, action: -1 }, () => 4);
    const publicView = { seat: null, paused: false, interrupted: false, ready: 2 } as const;
    const assignment = {
        ...slot,
        players: [1, 2],
        table: 1,
        station: 1,
        physical: null,
        ready: [0, 1],
        allowed: [0, 1],
        view: { ...toVisibleMatch(storage.game, pass, 1), ...publicView, seat: 1 }
    } as const;
    const station = renderToStaticMarkup(createElement(GameBoard, { assignment, labels: ['Ari', 'Bo'], submit() {} }));
    expect.soft(station).toContain('Blue pawn 2 · 0 → 1');
    expect.soft(station).toContain('Red rolled 4 · Pass');
    const broadcast = renderToStaticMarkup(createElement(RoundBoard, { view: { ...toVisibleMatch(storage.game, pass, null), ...publicView }, ended: false }));
    expect.soft(broadcast).toContain('Red rolled 4 · Pass');
    const choice = computeRoundTurn(pass, { id: match.id, revision: 3, seat: 1, action: -1 }, () => 5);
    const pending = renderToStaticMarkup(createElement(RoundBoard, { view: { ...toVisibleMatch(storage.game, choice, null), ...publicView }, ended: false }));
    expect.soft(pending).toContain('Red rolled 4 · Pass');
    expect(pending.match(/Blue rolled 5/g)).toHaveLength(1);
});
