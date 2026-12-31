import {
    afterEach,
    assert,
    expect,
    it,
    vi
} from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { openTable } from './round-table.ts';

afterEach(() => {
    vi.useRealTimers();
});

it('keeps the Black Hole deadline on illegal moves and awards one loss after disconnect', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const table = await openTable('black-hole');
    table.event.title = 'Black Hole (30s) · Alex';
    const lobby = await table.lobby('organizer');
    expect(await lobby.read()).toEqual({ game: 'black-hole', turnSeconds: 30 });
    table.event.availableSeats = 0;
    const red = await table.connect('player-a', false);
    await red.read();
    const blue = await table.connect('player-b', false);
    const { match, turnDeadline } = await red.read();
    await blue.read();
    assert(isApiJsonObject(match));
    expect(turnDeadline).toBe(Date.now() + 30000);
    await vi.advanceTimersByTimeAsync(5000);
    const turn = { kind: 'turn', id: match.id, revision: 0, action: 0 };
    blue.send(turn);
    expect(await blue.read()).toMatchObject({ match, turnDeadline });
    red.send({ ...turn, action: 21 });
    expect(await red.read()).toMatchObject({ match, turnDeadline });
    red.send(turn);
    const moved = await blue.read();
    expect(moved).toMatchObject({ match: { history: ['Red 1 · A1'] }, turnDeadline: Date.now() + 30000 });
    await red.read();
    blue.socket.close();
    expect(await red.read()).toMatchObject({ paused: true, turnDeadline: moved.turnDeadline });
    await vi.advanceTimersByTimeAsync(30000);
    const final = await red.read();
    expect(final.match).toMatchObject({ revision: 2, result: { winner: 0, reason: 'Time expired' } });
    const restored = await table.connect('player-b', false);
    expect((await restored.read()).match).toEqual(final.match);
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toMatchObject({ people: [{ wins: 1 }, { losses: 1 }], computer: [] });
});

it('scores a full untimed Black Hole draw on the computer court only', async () => {
    using random = vi.spyOn(Math, 'random').mockReturnValue(0.999);
    const table = await openTable('black-hole');
    table.event.mixed = true;
    table.event.availableSeats = 1;
    table.event.players = ['player-a'];
    const lobby = await table.lobby('organizer');
    expect(await lobby.read()).toEqual({ game: 'black-hole' });
    table.event.availableSeats = 0;
    const player = await table.connect('player-a', false);
    const { match } = await player.read();
    assert(isApiJsonObject(match));
    for (let revision = 0; revision < 20; revision += 2) {
        const turn = { kind: 'turn', id: match.id, revision, action: 20 - revision };
        player.send(turn);
        const reply = await player.read();
        expect(reply).not.toHaveProperty('turnDeadline');
        expect(reply.match).toMatchObject({ revision: revision + 2 });
        player.send(turn);
        expect(await player.read()).toEqual(reply);
    }
    const watcher = await table.connect('visitor', true);
    expect((await watcher.read()).match).toMatchObject({ result: { winner: 'draw' } });
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toMatchObject({ people: [], computer: [{ draws: 1 }] });
});
