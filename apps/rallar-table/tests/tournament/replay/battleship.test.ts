import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
    assert,
    expect,
    test
} from 'vitest';

import { computeCup, toCupView } from '../../../server/tournament/cup.ts';
import { toStationView, toTournamentView } from '../../../server/tournament/to-tournament-view.ts';
import { RoundBoard } from '../../../src/game-night/round-table.tsx';
import {
    goldFleet,
    navyFleet,
    winningShots
} from '../../battleship/won-battleship-game.ts';
import {
    observer,
    phones,
    play,
    restart,
    startMatch,
    station
} from './phone-match.ts';

const screen = { game: 'battleship', tableCount: 1, mode: 'auto', showingInvitation: false } as const;

test('recovers each private deployment and resumes interleaved fire on the right phones', () => {
    const opening = restart(startMatch('battleship'));
    const deployed = restart(play(opening, 0, navyFleet));
    expect(toCupView(deployed, phones[1]).assignments[0].view.match?.position).toMatchObject({ fleet: [], settingUp: true });
    const ready = restart(play(deployed, 1, goldFleet));
    const hit = restart(play(ready, 0, 50));
    const miss = restart(play(hit, 1, 99));
    const resumed = restart(play(miss, 0, 51));
    const shots = [{ cell: 50, mark: 'Hit' }, { cell: 51, mark: 'Hit' }];
    const incoming = [{ cell: 99, mark: 'Miss' }];
    const publicWaters = { side: 1, settingUp: false, shots, incoming };
    const publicView = toTournamentView(observer, resumed, screen);
    expect(JSON.stringify(publicView)).not.toMatch(/"fleets?"|"attacks"/);
    expect(publicView.cup?.assignments[0].view.match).toEqual({
        id: '100/1/1',
        revision: 5,
        history: ['Navy deployed', 'Gold deployed', 'Navy F1 · Hit', 'Gold J10 · Miss', 'Navy F2 · Hit'],
        position: publicWaters
    });
    expect(toCupView(resumed, phones[0]).assignments[0].view.match?.position).toEqual({ ...publicWaters, fleet: navyFleet });
    expect(toCupView(resumed, phones[1]).assignments[0].view.match?.position).toEqual({ ...publicWaters, shots: incoming, incoming: shots, fleet: goldFleet });
});

test('rejects inconsistent fleet counts, deployments, shot order, marks and announcements on restart', () => {
    const ready = play(play(startMatch('battleship'), 0, navyFleet), 1, goldFleet);
    const active = play(play(play(ready, 0, 50), 1, 99), 0, 51);
    const [assignment] = active.assignments;
    const battle = assignment.play;
    assert(battle?.game === 'battleship');
    const { position, history } = battle.match;
    const [shots, incoming] = position.attacks;
    for (
        const change of [
            { fleets: [navyFleet] },
            { fleets: [navyFleet, goldFleet, navyFleet] },
            { fleets: [[0, 0, 20, 30, 40], goldFleet] },
            { attacks: [shots] },
            { attacks: [shots, [], incoming] },
            { attacks: [shots, [...incoming, ...incoming]] },
            { attacks: [[shots[0], shots[0]], incoming] },
            { attacks: [[{ cell: 50, mark: 'Miss' }, shots[1]], incoming] },
            { attacks: [[null, shots[1]], incoming] },
            { side: 0 }
        ]
    ) {
        const match = { ...battle.match, position: { ...position, ...change } };
        const invalid = { ...assignment, play: { ...battle, match } };
        expect(() => restart(active, { ...active, assignments: [invalid] })).toThrow(TypeError);
    }
    for (const moves of [history.with(0, 'Gold deployed'), history.with(3, 'Gold J10 · Hit'), history.slice(0, -1)]) {
        const match = { ...battle.match, history: moves, revision: moves.length };
        const invalid = { ...assignment, play: { ...battle, match } };
        expect(() => restart(active, { ...active, assignments: [invalid] })).toThrow(TypeError);
    }
});

test('a paired station hands off one fleet at a time, then shares only public waters on the final board', () => {
    const first = play(startMatch('battleship', true), 0, navyFleet);
    expect(toCupView(first, station).assignments[0].view).toMatchObject({ seat: 1, match: { position: { fleet: [] } } });
    let cup = play(first, 1, goldFleet);
    const view = toCupView(cup, station).assignments[0].view;
    expect(view).toMatchObject({ seat: 0, match: { position: { fleet: navyFleet } } });
    const revoked = { ...station, stations: [] };
    for (const viewer of [...phones, observer, revoked]) {
        expect(JSON.stringify(toTournamentView(viewer, cup, screen))).not.toMatch(/"fleets?"|"attacks"/);
    }
    const shot = { type: 'turn', slot: 1, attempt: 1, seat: 0, id: view.match!.id, revision: 2, action: 50 } as const;
    expect(computeCup(cup, shot, revoked).left).toBeDefined();
    expect(computeCup(cup, shot, { ...station, online: () => false }).left).toBeDefined();
    expect(computeCup(cup, { ...shot, revision: 1 }, station).left).toBeDefined();
    for (const [index, cell] of winningShots.entries()) {
        cup = play(cup, 0, cell);
        if (cell !== 91) {
            expect(toCupView(cup, station).assignments[0].view.match?.position).toMatchObject({ fleet: goldFleet });
            cup = play(cup, 1, index + 50);
        }
    }
    const [finish] = toCupView(cup, observer).finishes;
    const paired = toStationView(toTournamentView(station, cup, screen), { station: 1, call: { slot: 1, attempt: 1 } }, null);
    expect(paired?.assignment).toEqual(finish);
    expect(finish).toMatchObject({ allowed: [], view: { seat: null, match: { result: { winner: 0, reason: 'Navy sank all five ships.' } } } });
    expect(JSON.stringify(finish)).not.toMatch(/"fleets?"|"attacks"/);
    const html = renderToStaticMarkup(createElement(RoundBoard, { view: finish.view, ended: true }));
    expect(html).toContain('Navy shots');
    expect(html).toContain('Gold shots');
    expect(html).toContain('J2 Sunk');
    expect(html).not.toMatch(/Your fleet|Fire /);
    expect(toCupView(restart(cup), observer)).toMatchObject({ finishes: [], assignments: [], draw: { champion: 1 } });
});
