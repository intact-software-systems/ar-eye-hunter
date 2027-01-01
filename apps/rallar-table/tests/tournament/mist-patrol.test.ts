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
const storage = { game: 'mist-patrol', lobbyId: 'mist', closesAt: 100000, tableCount: 1 } as const;

test('private orders replay legally after restart and public boards never include undisclosed roles', () => {
    const initial = createCup(roster, 'mist-patrol', 1);
    assert(initial.right, initial.left);
    const organizer = { ...access, actor: { ...access.actor, principalId: null, organizer: true } };
    const second = { ...access, actor: { ...access.actor, principalId: 'owner-2' } };
    const pair = { slot: 1, attempt: 1 };
    const called = computeCup(initial.right, { ...pair, type: 'call', station: null }, organizer).right!;
    const first = computeCup(called, { ...pair, type: 'ready', seat: 0 }, access).right!;
    expect(toCupView(first, second).assignments[0].view.match).toBeUndefined();
    let cup = computeCup(first, { ...pair, type: 'ready', seat: 1 }, second).right!;
    const actions = [
        'deploy LRT',
        'deploy TLR',
        'step A1 A2',
        'step B5 B4',
        'step A2 A3',
        'step B4 B5',
        'step C1 C2',
        'step B5 B4',
        'step C2 C3',
        'step B4 B5'
    ];
    for (const [revision, action] of actions.entries()) {
        const seat = revision % 2 ? 1 : 0;
        const next = computeCup(cup, { ...pair, type: 'turn', seat, id: '300/1/1', revision, action }, seat ? second : access);
        assert(next.right);
        cup = next.right;
        if (revision === 4) {
            const saved = JSON.parse(JSON.stringify({ roster: { ...roster, revision: 320 }, cup }));
            const recovered = decodeTournamentSnapshot(saved, storage);
            expect(recovered.cup).toEqual(cup);
            cup = recovered.cup!;
            expect(JSON.stringify(toCupView(cup, organizer))).not.toMatch(/orders|Tide|Reed|Lark|LRT/);
            const own = toCupView(cup, access).assignments[0].view;
            expect(own.match?.position).toMatchObject({
                board: expect.arrayContaining([{ seat: 0, role: 'Lark', revealed: false }, { seat: 1, role: null, revealed: false }])
            });
            const position = saved.cup.assignments[0].play.match.position;
            position.orders[0] = 'deploy RRR';
            expect(() => decodeTournamentSnapshot(saved, storage)).toThrow(TypeError);
            position.orders[0] = 'deploy LRT';
            position.orders[2] = 'step B1 B3';
            expect(() => decodeTournamentSnapshot(saved, storage)).toThrow(TypeError);
            position.orders[2] = 'step A1 A2';
            position.board[6].role = 'Reed';
            expect(() => decodeTournamentSnapshot(saved, storage)).toThrow(TypeError);
        }
    }
    const finish = toCupView(cup, access).finishes[0];
    expect(finish.view.match?.result?.winner).toBe(0);
    expect(JSON.stringify(finish)).not.toMatch(/orders|Tide|Reed|Lark|LRT/);
    const tv = renderToStaticMarkup(createElement(RoundBoard, { view: finish.view, ended: true }));
    expect(tv).toContain('held both beacons');
    expect(tv).not.toMatch(/Tide|Reed|Lark/);
});

test('shared station starts covered and only receives the active projection', () => {
    const station = { ...access, actor: { principalId: null, organizer: false, station: 1 as const }, stations: [1] as const };
    const organizer = { ...station, actor: { ...access.actor, organizer: true } };
    const pair = { slot: 1, attempt: 1 };
    const initial = createCup(roster, 'mist-patrol', 1);
    assert(initial.right, initial.left);
    const called = computeCup(initial.right, { ...pair, type: 'call', station: 1 }, organizer).right!;
    const first = computeCup(called, { ...pair, type: 'ready', seat: 0 }, station).right!;
    const started = computeCup(first, { ...pair, type: 'ready', seat: 1 }, station).right!;
    const next = computeCup(started, { ...pair, type: 'turn', seat: 0, id: '300/1/1', revision: 0, action: 'deploy LRT' }, station).right!;
    const assignment = toCupView(next, station).assignments[0];
    expect(assignment.view.seat).toBe(1);
    expect(JSON.stringify(assignment)).not.toMatch(/Lark|Reed|Tide|orders/);
    const screen = renderToStaticMarkup(createElement(GameBoard, { assignment, labels: ['A', 'B'], submit() {} }));
    expect(screen).not.toContain('Deploy patrol');
    expect(screen).toContain('Ready for turn');
});
