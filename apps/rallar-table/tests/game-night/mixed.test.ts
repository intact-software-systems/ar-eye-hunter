import { expect, it, vi } from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { playComputerTurns } from '../../server/play-computer-turns.ts';
import { toParticipantCode } from '../../src/game-night/participant-code.ts';
import type { NightGame } from '../../src/game-night/round.ts';
import { openTable, startTable } from './round-table.ts';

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

const openings = [
    { game: 'checkers', action: ['a3', 'b4'] },
    { game: 'hex', action: 58 },
    { game: 'reversi', action: 'c4' },
    { game: 'four-in-a-row', action: 3 },
    { game: 'battleship', action: [0, 10, 20, 30, 40] }
] as const;

it.each(openings)('$game delivers a computer reply only for a legal player move', async ({ game, action }) => {
    const table = await startMixed(game);
    const player = await table.connect('player-a', false);
    const opening = await player.read();
    expect(opening).toMatchObject({ game, seat: 0, ready: 2, paused: false, match: { revision: 0 } });
    if (!isApiJsonObject(opening.match)) {
        throw new Error('No opening match');
    }
    const watcher = await table.connect('visitor', true);
    const watching = await watcher.read();
    const turn = { kind: 'turn', id: opening.match.id, revision: 0, action };
    watcher.send(turn);
    expect(await watcher.read()).toEqual(watching);
    player.send({ ...turn, action: false });
    expect(await player.read()).toEqual(opening);
    player.send(turn);
    const reply = await player.read();
    expect(reply).toMatchObject({ match: { revision: 2, position: { side: 0 } } });
    const shared = await watcher.read();
    expect(shared).toMatchObject({ seat: null, match: { revision: 2, position: { side: 0 } } });
    if (game === 'battleship') {
        expect(reply).toMatchObject({ match: { position: { fleet: action, settingUp: false } } });
        expect(shared.match).toEqual({
            id: opening.match.id,
            revision: 2,
            history: ['Navy deployed', 'Gold deployed'],
            position: { side: 0, settingUp: false, shots: [], incoming: [] }
        });
    }
    player.send(turn);
    expect(await player.read()).toEqual(reply);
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

it('records a computer win separately as a loss for the human, without a synthetic participant', async () => {
    using random = vi.spyOn(Math, 'random').mockReturnValue(0);
    const table = await startMixed('four-in-a-row');
    const player = await table.connect('player-a', false);
    const { match } = await player.read();
    if (!isApiJsonObject(match)) {
        throw new Error('Missing match');
    }
    for (const [turn, action] of [0, 1, 0, 1].entries()) {
        player.send({ kind: 'turn', id: match.id, revision: turn * 2, action });
        expect(await player.read()).toMatchObject({ match: { revision: turn * 2 + 2 } });
    }
    const visitor = await table.lobby('visitor', { kind: 'standings' });
    expect(await visitor.read()).toEqual({
        people: [],
        computer: [{ player: toParticipantCode('player-a'), wins: 0, draws: 0, losses: 1 }]
    });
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
