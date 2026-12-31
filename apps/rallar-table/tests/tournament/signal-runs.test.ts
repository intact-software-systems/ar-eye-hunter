import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
    assert,
    expect,
    test
} from 'vitest';

import {
    computeCup,
    createCup,
    toCupView,
    type CupAccess
} from '../../server/tournament/cup.ts';
import { decodeTournamentSnapshot } from '../../server/tournament/decode-tournament-snapshot.ts';
import { RoundBoard } from '../../src/game-night/round-table.tsx';
import { GameBoard } from '../../src/tournament/game-board.tsx';

const entrants = [1, 2].map((id) => ({
    id,
    name: 'Player ' + id,
    publicName: false,
    present: true,
    owner: 'owner-' + id,
    claimant: null
}));
const roster = { format: 'winner-stays', mixedGames: false, title: 'Cup', revision: 300, nextId: 3, entrants } as const;
const access: CupAccess = {
    roster,
    actor: { principalId: 'owner-1', organizer: false, station: null },
    stations: [],
    online: () => true
};
const storage = { game: 'signal-runs', lobbyId: 'signal', closesAt: 100000, tableCount: 1 } as const;
test('replays private phone deals, rejects altered snapshots and releases only a public finish', () => {
    const first = createCup(roster, 'signal-runs', 1);
    expect(first.left).toBeUndefined();
    const organizer = { ...access, actor: { ...access.actor, principalId: null, organizer: true } };
    const second = { ...access, actor: { ...access.actor, principalId: 'owner-2' } };
    const pair = { slot: 1, attempt: 1 };
    const called = computeCup(first.right!, { ...pair, type: 'call', station: null }, organizer).right!;
    const waiting = computeCup(called, { ...pair, type: 'ready', seat: 0 }, access).right!;
    expect(toCupView(waiting, second).assignments[0].view.match).toBeUndefined();
    let cup = computeCup(waiting, { ...pair, type: 'ready', seat: 1 }, second).right!;
    for (let revision = 0; revision < 20; revision++) {
        const seat = revision % 2 ? 1 : 0;
        const action = revision < 18 ? 'draw' : 'pass';
        const next = computeCup(cup, { ...pair, type: 'turn', seat, id: '300/1/1', revision, action }, seat ? second : access);
        assert(next.right);
        cup = next.right;
        if (revision === 3) {
            const saved = JSON.parse(JSON.stringify({ roster: { ...roster, revision: 310 }, cup }));
            const recovered = decodeTournamentSnapshot(saved, storage);
            expect(recovered.cup).toEqual(cup);
            cup = recovered.cup!;
            expect(toCupView(cup, access).assignments[0].view.match?.position).toMatchObject({ rack: expect.arrayContaining([expect.any(String)]) });
            expect(JSON.stringify(toCupView(cup, organizer))).not.toMatch(/"deal"|"racks"|"stock"|"[ABCD][1-7]"/);
            const position = saved.cup.assignments[0].play.match.position;
            position.racks.reverse();
            expect(() => decodeTournamentSnapshot(saved, storage)).toThrow(TypeError);
            position.racks.reverse();
            position.deal[0] = position.deal[1];
            expect(() => decodeTournamentSnapshot(saved, storage)).toThrow(TypeError);
        }
    }
    const [finish] = toCupView(cup, access).finishes;
    expect(finish.view.match?.result?.winner).toBe('draw');
    expect(JSON.stringify(finish)).not.toMatch(/"deal"|"racks"|"stock"|"[ABCD][1-7]"/);
    const tv = renderToStaticMarkup(createElement(RoundBoard, { view: finish.view, ended: true }));
    expect(tv).toContain('All passed');
});

test('a shared station receives just the active rack and starts concealed', () => {
    const actor = { principalId: null, organizer: false, station: 1 as const };
    const station = { ...access, actor, stations: [1] as const };
    const organizer = { ...station, actor: { ...access.actor, organizer: true } };
    const pair = { slot: 1, attempt: 1 };
    const cup = createCup(roster, 'signal-runs', 1).right!;
    const called = computeCup(cup, { ...pair, type: 'call', station: 1 }, organizer).right!;
    const first = computeCup(called, { ...pair, type: 'ready', seat: 0 }, station).right!;
    const live = computeCup(first, { ...pair, type: 'ready', seat: 1 }, station).right!;
    const assignment = toCupView(live, station).assignments[0];
    const play = live.assignments[0].play;
    assert(play?.game === 'signal-runs');
    expect(assignment.view.match?.position).toMatchObject({ rack: play.match.position.racks[0] });
    for (const tile of play.match.position.racks[1]) {
        expect(JSON.stringify(assignment)).not.toContain('"' + tile + '"');
    }
    const screen = renderToStaticMarkup(createElement(GameBoard, { assignment, labels: ['A', 'B'], submit() {} }));
    expect(screen).not.toContain('Your rack');
    expect(screen).toContain('Ready for turn');
});

test('reconstructs public route changes with the original private inventory', () => {
    const organizer = { ...access, actor: { ...access.actor, organizer: true } };
    const second = { ...access, actor: { ...access.actor, principalId: 'owner-2' } };
    const pair = { slot: 1, attempt: 1 };
    const cup = createCup(roster, 'signal-runs', 1).right!;
    const called = computeCup(cup, { ...pair, type: 'call', station: null }, organizer).right!;
    const first = computeCup(called, { ...pair, type: 'ready', seat: 0 }, access).right!;
    const started = computeCup(first, { ...pair, type: 'ready', seat: 1 }, second).right!;
    const saved = JSON.parse(JSON.stringify({ roster: { ...roster, revision: 320 }, cup: started }));
    const position = saved.cup.assignments[0].play.match.position;
    const red = ['A1', 'A2', 'A3', 'A4', 'A5'];
    const blue = ['B4', 'C4', 'D4', 'B6', 'B7'];
    position.racks = [red, blue];
    position.stock = position.deal.filter((tile: string) => !red.includes(tile) && !blue.includes(tile));
    position.deal = [...red, ...blue, ...position.stock];
    const initial = decodeTournamentSnapshot(saved, storage).cup!;
    const turn = { ...pair, type: 'turn', id: '300/1/1' } as const;
    const built = computeCup(initial, { ...turn, seat: 0, revision: 0, action: ['A1A2A3A4'] }, access).right!;
    const split = computeCup(built, { ...turn, seat: 1, revision: 1, action: ['A1A2A3', 'A4B4C4D4'] }, second).right!;
    const recovered = decodeTournamentSnapshot(JSON.parse(JSON.stringify({ ...saved, cup: split })), storage).cup!;
    expect(toCupView(recovered, access).assignments[0].view.match).toMatchObject({
        revision: 2,
        position: { scores: [13, 16], rack: ['A5'], routes: ['A1A2A3', 'A4B4C4D4'] }
    });
    expect(toCupView(recovered, second).assignments[0].view.match?.position).toMatchObject({ rack: ['B6', 'B7'] });
});
