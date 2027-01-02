import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { openTable, startTable } from './round-table.ts';

afterEach(() => {
    vi.useRealTimers();
});

async function startTimedTable(capacity: 1 | 2) {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const table = await openTable('four-in-a-row');
    table.event.title = 'Four in a Row (30s) · Alex';
    table.event.mixed = capacity === 1;
    table.event.availableSeats = capacity;
    const lobby = await table.lobby('organizer');
    expect(await lobby.read()).toEqual({ game: 'four-in-a-row', turnSeconds: 30 });
    table.event.availableSeats = 0;
    return table;
}

it('keeps the original deadline across handoff and rejects a move at expiry even before the timer fires', async () => {
    const table = await startTimedTable(2);
    const first = await table.connect('player-a', false);
    expect(await first.read()).not.toHaveProperty('turnDeadline');
    const gold = await table.connect('player-b', false, { timed: false });
    const opened = await first.read();
    await gold.read();
    const deadline = Date.now() + 30000;
    expect(opened.turnDeadline).toBe(deadline);
    if (!isApiJsonObject(opened.match)) {
        throw new Error('Missing match');
    }
    vi.setSystemTime(deadline - 1);
    const red = await table.connect('player-a', false);
    expect(await red.read()).toEqual(opened);
    const turn = { kind: 'turn', action: 3, id: opened.match.id, revision: 0 };
    red.send({ ...turn, revision: 1 });
    expect(await red.read()).toEqual(opened);
    vi.setSystemTime(deadline);
    red.send({ ...turn, turnDeadline: deadline + 30000 });
    const final = await red.read();
    expect(final).not.toHaveProperty('turnDeadline');
    expect(final.match).toEqual({ ...opened.match, revision: 1, result: { winner: 1, reason: 'Time expired' } });
    expect((await gold.read()).match).toEqual(final.match);
    red.send(turn);
    expect(await red.read()).toEqual(final);
    const watcher = await table.connect('visitor', true);
    expect((await watcher.read()).match).toEqual(final.match);
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toEqual({
        people: [
            { player: '#J10FVFZ', wins: 1, draws: 0, losses: 0 },
            { player: '#K4X9XGI', wins: 0, draws: 0, losses: 1 }
        ],
        computer: []
    });
});

it('lets the connected player move on time and awards a win when the absent opponent runs out', async () => {
    const table = await startTimedTable(2);
    const red = await table.connect('player-a', false);
    await red.read();
    const gold = await table.connect('player-b', false);
    const { match } = await red.read();
    await gold.read();
    if (!isApiJsonObject(match)) {
        throw new Error('Missing match');
    }
    await vi.advanceTimersByTimeAsync(5000);
    gold.socket.close();
    expect(await red.read()).toMatchObject({ ready: 1, paused: false, match });
    red.send({ kind: 'turn', action: 3, id: match.id, revision: 0 });
    const moved = await red.read();
    expect(moved).toMatchObject({ ready: 1, paused: true, turnDeadline: Date.now() + 30000, match: { revision: 1 } });
    await vi.advanceTimersByTimeAsync(10000);
    const watcher = await table.connect('visitor', true);
    expect(await watcher.read()).toMatchObject({ match: moved.match, turnDeadline: moved.turnDeadline });
    await vi.advanceTimersByTimeAsync(15000);
    watcher.send({ kind: 'refresh' });
    expect(await watcher.read()).toMatchObject({ match: moved.match, turnDeadline: moved.turnDeadline });
    await vi.advanceTimersByTimeAsync(5000);
    const final = await watcher.read();
    expect(final.match).toMatchObject({ revision: 2, history: ['4'], result: { winner: 0, reason: 'Time expired' } });
    expect((await red.read()).match).toEqual(final.match);
    const restored = await table.connect('player-b', false);
    expect((await restored.read()).match).toEqual(final.match);
});

it('retires timed computer turns on release and interruption without scoring either round', async () => {
    const table = await startTimedTable(1);
    const first = await table.connect('player-a', false);
    const { match } = await first.read();
    if (!isApiJsonObject(match)) {
        throw new Error('Missing match');
    }
    await vi.advanceTimersByTimeAsync(1000);
    first.send({ kind: 'turn', action: 3, id: match.id, revision: 0 });
    expect(await first.read()).toMatchObject({ turnDeadline: Date.now() + 30000, match: { revision: 2 } });
    table.event.occurrence++;
    const next = await table.connect('player-a', false);
    const restarted = await next.read();
    if (!isApiJsonObject(restarted.match)) {
        throw new Error('Missing match');
    }
    next.send({ kind: 'interrupt', id: restarted.match.id, revision: 0 });
    const stopped = await next.read();
    expect(stopped.interrupted).toBe(true);
    expect(stopped).not.toHaveProperty('turnDeadline');
    await vi.advanceTimersByTimeAsync(30000);
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toEqual({ people: [], computer: [] });
});

it('ignores client requests to time a default game', async () => {
    const table = await startTable('four-in-a-row');
    const first = await table.connect('player-a', false, { timed: true });
    await first.read();
    const second = await table.connect('player-b', false, { timed: true });
    expect(await second.read()).not.toHaveProperty('turnDeadline');
});

it('does not award a timeout on a released court before the next player connects', async () => {
    const table = await startTimedTable(1);
    const player = await table.connect('player-a', false);
    expect(await player.read()).toMatchObject({ turnDeadline: Date.now() + 30000 });
    table.event.occurrence++;
    table.event.availableSeats = 1;
    await vi.advanceTimersByTimeAsync(15000);
    const before = await table.lobby('visitor', { kind: 'standings' });
    expect(await before.read()).toEqual({ people: [], computer: [] });
    await vi.advanceTimersByTimeAsync(15000);
    expect(await player.read()).toEqual({ closed: 4004 });
    const after = await table.lobby('visitor', { kind: 'standings' });
    expect(await after.read()).toEqual({ people: [], computer: [] });
});

it('settles an elapsed turn once when the same court is verified after everyone disconnected', async () => {
    const table = await startTimedTable(1);
    const player = await table.connect('player-a', false);
    const { match } = await player.read();
    if (!isApiJsonObject(match)) {
        throw new Error('Missing match');
    }
    player.socket.close(1000);
    expect(await player.read()).toEqual({ closed: 1000 });
    await vi.advanceTimersByTimeAsync(31000);
    const unverified = await table.lobby('visitor', { kind: 'standings' });
    expect(await unverified.read()).toEqual({ people: [], computer: [] });

    const restored = await table.connect('player-a', false);
    const final = await restored.read();
    expect(final.match).toEqual({ ...match, revision: 1, result: { winner: 1, reason: 'Time expired' } });
    const watcher = await table.connect('visitor', true);
    expect((await watcher.read()).match).toEqual(final.match);
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toEqual({
        people: [],
        computer: [{ player: '#K4X9XGI', wins: 0, draws: 0, losses: 1 }]
    });
});
