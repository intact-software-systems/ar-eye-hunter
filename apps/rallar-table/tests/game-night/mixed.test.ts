import {
    assert,
    expect,
    it,
    vi
} from 'vitest';

import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';

import { playComputerTurns } from '../../server/play-computer-turns.ts';
import * as Checkers from '../../src/checkers/choose-turn.ts';
import * as CheckersRules from '../../src/checkers/is-position.ts';
import type { NightGame } from '../../src/game-night/round.ts';
import * as Hex from '../../src/hex/choose-turn.ts';
import * as HexRules from '../../src/hex/is-position.ts';
import * as Hnefatafl from '../../src/hnefatafl/choose-turn.ts';
import * as HnefataflRules from '../../src/hnefatafl/is-position.ts';
import * as Mancala from '../../src/mancala/choose-turn.ts';
import * as MancalaRules from '../../src/mancala/is-position.ts';
import * as Morris from '../../src/morris/choose-turn.ts';
import * as MorrisRules from '../../src/morris/is-position.ts';
import * as Reversi from '../../src/reversi/choose-turn.ts';
import * as ReversiRules from '../../src/reversi/is-position.ts';
import { openTable, startTable } from './round-table.ts';

const openings = [
    { game: 'checkers', action: ['a3', 'b4'], winner: 0 },
    { game: 'hex', action: 58, winner: 1 },
    { game: 'nine-mens-morris', action: { from: null, to: 0, remove: null }, winner: 'draw' },
    { game: 'hnefatafl', action: { from: 56, to: 45 }, winner: 0 },
    { game: 'mancala', action: 0, winner: 1 },
    { game: 'reversi', action: 'c4', winner: 1 },
    { game: 'four-in-a-row', action: 3, winner: 1 },
    { game: 'battleship', action: [0, 10, 20, 30, 40], winner: 0 }
] as const;

async function startMixed(game: NightGame) {
    const table = await openTable(game);
    table.event.mixed = true;
    table.event.availableSeats = 1;
    table.event.players = ['player-a'];
    const lobby = await table.lobby('organizer');
    expect(await lobby.read()).toEqual({ game });
    table.event.availableSeats = 0;
    return table;
}

function choosePlayerTurn(game: typeof openings[number]['game'], { position, history }: ApiJsonObject) {
    assert(Array.isArray(history) && history.every((move) => typeof move === 'string'));
    switch (game) {
        case 'checkers':
            assert(CheckersRules.isPosition(position));
            return Checkers.chooseTurn(position, 'Easy', 0);
        case 'hex':
            assert(HexRules.isPosition(position, history));
            return Hex.chooseTurn(position, 'Easy', 0);
        case 'hnefatafl':
            assert(HnefataflRules.isPosition(position, history));
            return Hnefatafl.chooseTurn(position, 'Easy', 0);
        case 'mancala':
            assert(MancalaRules.isPosition(position, history));
            return Mancala.chooseTurn(position, 'Easy', 0);
        case 'nine-mens-morris':
            assert(MorrisRules.isPosition(position));
            return Morris.chooseTurn(position, 'Easy', 0);
        case 'reversi':
            assert(ReversiRules.isPosition(position));
            return Reversi.chooseTurn(position, 'Easy', 0);
        case 'four-in-a-row':
            return 0;
        case 'battleship':
            assert(isApiJsonObject(position) && Array.isArray(position.shots));
            return position.shots.length;
    }
}

function expectSpectatorView(reply: ApiJsonObject, shared: ApiJsonObject) {
    const { match } = reply;
    assert(isApiJsonObject(match) && isApiJsonObject(match.position));
    if (reply.game !== 'battleship') {
        expect(shared).toEqual({ ...reply, seat: null });
        return;
    }
    const { side, settingUp, shots, incoming, result } = match.position;
    const position = { side, settingUp, shots, incoming, ...(result && { result }) };
    expect(shared).toEqual({ ...reply, seat: null, match: { ...match, position } });
}

it.each(openings)('$game completes a computer round and scores the human once through retries', async ({ game, action, winner }) => {
    using random = vi.spyOn(Math, 'random').mockReturnValue(0.4);
    const table = await startMixed(game);
    const player = await table.connect('player-a', false);
    const opening = await player.read();
    expect(opening).toMatchObject({ game, seat: 0, ready: 2, paused: false, match: { revision: 0 } });
    if (!isApiJsonObject(opening.match)) {
        throw new Error('No opening match');
    }
    const watcher = await table.connect('visitor', true);
    const watching = await watcher.read();
    expectSpectatorView(opening, watching);
    const turn = { kind: 'turn', id: opening.match.id, revision: 0, action };
    watcher.send(turn);
    expect(await watcher.read()).toEqual(watching);
    player.send({ ...turn, action: false });
    expect(await player.read()).toEqual(opening);
    player.send(turn);
    let reply = await player.read();
    expect(reply).toMatchObject({ match: { revision: game === 'mancala' ? 3 : 2 } });
    expectSpectatorView(reply, await watcher.read());
    if (game === 'mancala') {
        expect(reply.match).toMatchObject({ history: ['Pit 1', 'Pit 9', 'Pit 10'] });
    }
    if (game === 'battleship') {
        expect(reply.match).toEqual({
            id: opening.match.id,
            revision: 2,
            history: ['Navy deployed', 'Gold deployed'],
            position: { side: 0, fleet: action, settingUp: false, shots: [], incoming: [] }
        });
    }
    player.send(turn);
    expect(await player.read()).toEqual(reply);
    const early = await table.lobby('visitor', { kind: 'standings' });
    expect(await early.read()).toEqual({ people: [], computer: [] });

    for (let moves = 1; moves < 150; moves++) {
        const { match } = reply;
        assert(isApiJsonObject(match) && typeof match.revision === 'number');
        expect(match).toMatchObject({ position: { side: 0 } });
        const next = choosePlayerTurn(game, match);
        assert(next !== undefined);
        const command = { ...turn, revision: match.revision, action: next };
        player.send(command);
        reply = await player.read();
        assert(isApiJsonObject(reply.match));
        expect(reply.match.revision).toBeGreaterThan(match.revision);
        expectSpectatorView(reply, await watcher.read());
        if (reply.match.result) {
            player.send(command);
            expect(await player.read()).toEqual(reply);
            break;
        }
    }
    expect(reply.match).toMatchObject({ result: { winner }, position: { result: { winner } } });
    const visitor = await table.lobby('visitor', { kind: 'standings' });
    expect(await visitor.read()).toEqual({
        people: [],
        computer: [{
            player: '#K4X9XGI',
            wins: winner === 0 ? 1 : 0,
            draws: winner === 'draw' ? 1 : 0,
            losses: winner === 1 ? 1 : 0
        }]
    });
});

it('requires a claim, keeps a computer round through reconnect and resets on release', async () => {
    const table = await startMixed('four-in-a-row');
    table.event.deadline = Date.now() + 20000;
    expect(await (await table.connect('player-a', false)).read()).toEqual({ closed: 4001 });
    const watcher = await table.connect('visitor', true);
    expect(await watcher.read()).not.toHaveProperty('match');
    table.event.deadline = null;
    const player = await table.connect('player-a', false);
    const { match } = await player.read();
    expect(await watcher.read()).toMatchObject({ match });
    player.socket.close();
    expect(await watcher.read()).toMatchObject({ paused: true, match });
    const resumed = await table.connect('player-a', false);
    expect(await resumed.read()).toMatchObject({ paused: false, match });
    table.event.occurrence++;
    table.event.players = ['player-b'];
    const next = await table.connect('player-b', false);
    const view = await next.read();
    expect(view).toMatchObject({ seat: 0, match: { revision: 0 } });
    expect(view.match).not.toEqual(match);
});

it('ignores a computer mode requested by the ticket on a human table', async () => {
    const table = await startTable();
    const player = await table.connect('player-a', false, { capacity: 1, computer: true });
    const waiting = await player.read();
    expect(waiting).toMatchObject({ ready: 1 });
    expect(waiting).not.toHaveProperty('match');
});

it('finishes both computer moves when Black must pass at Reversi', () => {
    const board = { a1: 1, b1: 0, a8: 1, b8: 0 } as const;
    const final = playComputerTurns({
        game: 'reversi',
        match: { id: 'round', position: { side: 1, board }, revision: 0, history: [] }
    }, () => 0);
    expect(final.match).toMatchObject({ revision: 2, history: ['c1', 'c8'], result: { winner: 1 } });
});
