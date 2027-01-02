import {
    assert,
    expect,
    it
} from 'vitest';

import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { NightGame } from '../../../public-description.ts';
import { tournamentFinishes } from '../../persistence/tournament-finishes.ts';
import { mockDice } from '../../tournament/replay/mock-dice.ts';
import {
    harborTilesActions,
    mistPatrolActions,
    nightMarketActions,
    ridgeLinesActions,
    waypointsActions
} from '../../tournament/replay/party-actions.ts';
import { openTable, startTable } from '../round-table.ts';

interface RoundFinish {
    readonly game: NightGame;
    readonly dice: readonly number[];
    readonly actions: readonly ApiJsonValue[];
    readonly winner: number | 'draw';
}

const boardGames = ['checkers', 'hex', 'reversi', 'mancala', 'hnefatafl', 'nine-mens-morris', 'black-hole'] as const;

// Red climbs at 3, 32 and 61, then lands on 100 exactly. Blue rolls ones.
const climb = [3, 6, 3, 4, 5, 5, 6, 6, 2];
const races = [
    { game: 'stigespill', pawns: [0] },
    { game: 'stigespill-tactical', pawns: [0, 1] }
] as const;

function raceTurns({ game, pawns }: typeof races[number], computer: boolean): RoundFinish {
    const redTurns = pawns.flatMap((pawn) => climb.map((face) => ({ pawn, face })));
    const actions: number[] = [];
    const dice: number[] = [];
    for (const [index, { pawn, face }] of redTurns.entries()) {
        if (index > 0) {
            dice.push(1);
            if (!computer) {
                actions.push(...(game === 'stigespill' ? [-1] : [-1, 0]));
            }
        }
        dice.push(face);
        actions.push(...(game === 'stigespill' ? [-1] : [-1, pawn]));
    }
    return { game, actions, dice, winner: 0 };
}

const finishes: readonly RoundFinish[] = [
    ...boardGames.map((game) => {
        const finish = tournamentFinishes.find((entry) => entry.game === game);
        assert(finish, game);
        return finish;
    }),
    { game: 'harbor-tiles', dice: [], actions: harborTilesActions, winner: 0 },
    { game: 'mist-patrol', dice: [], actions: mistPatrolActions, winner: 0 },
    { game: 'night-market', dice: [], actions: nightMarketActions, winner: 0 },
    { game: 'ridge-lines', dice: [], actions: ridgeLinesActions, winner: 0 },
    { game: 'waypoints', dice: [], actions: waypointsActions, winner: 0 },
    { game: 'signal-runs', dice: [], actions: [...Array<string>(18).fill('draw'), 'pass', 'pass'], winner: 'draw' },
    { game: 'word-ferries', dice: [], actions: Array<string>(12).fill('pass'), winner: 'draw' },
    { game: 'lantern-case', dice: [], actions: [6, 6], winner: 'draw' },
    { game: 'festival-faces', dice: [], actions: Array.from({ length: 6 }, () => ['hide', [0, 1, 2, 3, 4]]).flat(), winner: 'draw' },
    { game: 'sugoroku', dice: Array<number>(15).fill(3), actions: Array.from({ length: 15 }, () => ['roll', 'river']).flat(), winner: 0 },
    ...races.map((race) => raceTurns(race, false))
];

it.each(finishes)('two humans resume $game, reject a stale turn and score the finish once', async ({ game, actions, winner, dice }) => {
    using rolls = mockDice(dice);
    const table = await startTable(game);
    const first = await table.connect('player-a', false);
    await first.read();
    const second = await table.connect('player-b', false);
    const players = [first, second];

    let views = await Promise.all(players.map((player) => player.read()));
    for (const [revision, action] of actions.entries()) {
        const { match } = views[0];
        assert(isApiJsonObject(match) && isApiJsonObject(match.position));
        const { side } = match.position;
        assert(side === 0 || side === 1);
        const turn = { kind: 'turn', id: match.id, revision, action };

        if (revision === 1) {
            players[side].socket.close();
            const opponent = players[1 - side];
            expect(await opponent.read()).toMatchObject({ paused: true });
            players[side] = await table.connect(side === 0 ? 'player-a' : 'player-b', false);
            expect(await players[side].read()).toEqual(views[side]);
            expect(await opponent.read()).toEqual(views[1 - side]);
            players[side].send({ ...turn, revision: 0 });
            expect(await players[side].read()).toEqual(views[side]);
        }

        players[side].send(turn);
        views = await Promise.all(players.map((player) => player.read()));
        for (const view of views) {
            expect(view.match).toMatchObject({ revision: revision + 1 });
        }
        if (revision + 1 === actions.length) {
            players[side].send(turn);
            expect(await players[side].read()).toEqual(views[side]);
        }
    }
    for (const view of views) {
        expect(view.match).toMatchObject({ result: { winner } });
    }

    const scores = await table.lobby('visitor', { kind: 'standings' });
    const people = ['#K4X9XGI', '#J10FVFZ'].map((player, seat) => ({
        player,
        wins: Number(seat === winner),
        draws: Number(winner === 'draw'),
        losses: Number(1 - seat === winner)
    }));
    const standings = await scores.read();
    expect(standings.people).toHaveLength(2);
    expect(standings).toMatchObject({
        people: expect.arrayContaining(people),
        computer: []
    });
});

it.each(races)('the human finishes $game against Easy and earns one separate win', async (race) => {
    const { game, actions, dice } = raceTurns(race, true);
    using rolls = mockDice(dice);
    const table = await openTable(game);
    table.event.mixed = true;
    table.event.players = ['player-a'];
    table.event.availableSeats = 1;
    expect(await (await table.lobby('organizer')).read()).toEqual({ game });
    table.event.availableSeats = 0;
    const player = await table.connect('player-a', false);
    let { match } = await player.read();
    for (const action of actions) {
        assert(isApiJsonObject(match));
        expect(match).toMatchObject({ position: { side: 0 } });
        player.send({ kind: 'turn', id: match.id, revision: match.revision, action });
        match = (await player.read()).match;
    }
    expect(match).toMatchObject({ revision: game === 'stigespill' ? 17 : 70, result: { winner: 0 }, position: { last: 100 } });
    const scores = await table.lobby('visitor', { kind: 'standings' });
    expect(await scores.read()).toMatchObject({ people: [], computer: [{ player: '#K4X9XGI', wins: 1, draws: 0, losses: 0 }] });
});
