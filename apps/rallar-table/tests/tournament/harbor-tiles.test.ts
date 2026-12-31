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
const storage = { game: 'harbor-tiles', lobbyId: 'sea', closesAt: 100000, tableCount: 1 } as const;
test('recovers flipped placements for the called phones and releases the winning harbour to TV', () => {
    const first = createCup(roster, 'harbor-tiles', 1);
    expect(first.left).toBeUndefined();
    const organizer = { ...access, actor: { ...access.actor, organizer: true } };
    const second = { ...access, actor: { ...access.actor, principalId: 'owner-2' } };
    const pair = { slot: 1, attempt: 1 };
    const called = computeCup(first.right!, { ...pair, type: 'call', station: null }, organizer).right!;
    const waiting = computeCup(called, { ...pair, type: 'ready', seat: 0 }, access).right!;
    expect(toCupView(waiting, second).assignments[0].view.match).toBeUndefined();
    let cup = computeCup(waiting, { ...pair, type: 'ready', seat: 1 }, second).right!;
    const moves = [
        'Hook 0° B1',
        'Hook flip-90° G6',
        'Wake flip-270° D3',
        'Wake flip-180° D7',
        'Pier flip-270° C3',
        'Bend flip-270° E2',
        'Bend flip-270° A4',
        'Pier flip-180° E1',
        'Raft flip-180° C6',
        'Raft flip-180° B7'
    ];
    for (const [revision, action] of moves.entries()) {
        const seat = revision % 2 ? 1 : 0;
        const next = computeCup(cup, { ...pair, type: 'turn', seat, id: '300/1/1', revision, action }, seat ? second : access);
        assert(next.right);
        cup = next.right;
        if (revision === 3) {
            const saved = JSON.parse(JSON.stringify({ roster: { ...roster, revision: 310 }, cup }));
            const recovered = decodeTournamentSnapshot(saved, storage);
            expect(recovered.cup).toEqual(cup);
            cup = recovered.cup!;
            saved.cup.assignments[0].play.match.history[1] = 'Blue · Hook 90° G6';
            expect(() => decodeTournamentSnapshot(saved, storage)).toThrow(TypeError);
        }
    }
    expect(cup.draw.champion).toBe(1);
    const [finish] = toCupView(cup, access).finishes;
    expect(finish.view.match?.result?.winner).toBe(0);
    const tv = renderToStaticMarkup(createElement(RoundBoard, { view: finish.view, ended: true }));
    expect(tv).toContain('Red wins with 33 points');
});
