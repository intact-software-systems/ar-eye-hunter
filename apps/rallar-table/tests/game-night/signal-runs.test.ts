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
it('projects a private timed draw and expires the disconnected opponent once', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const table = await openTable('signal-runs');
    table.event.title = 'Signal Runs (30s) · Alex';
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'signal-runs', turnSeconds: 30 });
    table.event.availableSeats = 0;
    const red = await table.connect('player-a', false);
    await red.read();
    const blue = await table.connect('player-b', false);
    const { match, turnDeadline } = await red.read();
    assert(isApiJsonObject(match));
    const firstBlue = await blue.read();
    const watch = await table.connect('visitor', true);
    await watch.read();
    await vi.advanceTimersByTimeAsync(1000);
    const turn = { kind: 'turn', id: match.id, revision: 0 };
    red.send({ ...turn, action: ['A1A1A1'] });
    expect(await red.read()).toMatchObject({ match, turnDeadline });
    red.send({ ...turn, action: 'draw' });
    const current = await red.read();
    expect(current.turnDeadline).toBe(Date.now() + 30000);
    const updated = await blue.read();
    const spectator = await watch.read();
    expect(spectator.match).toMatchObject({ history: ['Red drew a tile'], position: { rack: [], counts: [6, 5], stockCount: 17 } });
    assert(isApiJsonObject(current.match) && isApiJsonObject(current.match.position) && Array.isArray(current.match.position.rack));
    expect(current.match.position.rack).toHaveLength(6);
    for (const tile of current.match.position.rack) {
        expect(JSON.stringify([firstBlue, updated, spectator])).not.toContain('"' + tile + '"');
    }
    blue.socket.close();
    const restored = await table.connect('player-b', false);
    expect((await restored.read()).match).toEqual(updated.match);
    restored.socket.close();
    await vi.advanceTimersByTimeAsync(30000);
    expect((await (await table.connect('player-b', false)).read()).match).toMatchObject({
        revision: 2,
        result: { winner: 0, reason: 'Time expired' },
        position: { rack: [] }
    });
    expect(await (await table.lobby('visitor', { kind: 'standings' })).read()).toMatchObject({ people: [{ wins: 1 }, { losses: 1 }], computer: [] });
});

it('finishes the untimed Easy table with only public results', async () => {
    const table = await openTable('signal-runs');
    table.event.mixed = true;
    table.event.availableSeats = 1;
    table.event.players = ['player-a'];
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'signal-runs' });
    table.event.availableSeats = 0;
    const human = await table.connect('player-a', false);
    let current = await human.read();
    for (let step = 0; step < 30; step++) {
        const { match } = current;
        assert(isApiJsonObject(match) && isApiJsonObject(match.position));
        if (match.result) {
            break;
        }
        human.send({ kind: 'turn', id: match.id, revision: match.revision, action: match.position.stockCount ? 'draw' : 'pass' });
        current = await human.read();
        expect(current).not.toHaveProperty('turnDeadline');
        expect(JSON.stringify(current)).not.toMatch(/"deal"|"racks"|"stock"/);
    }
    expect(current.match).toMatchObject({ result: expect.any(Object), position: { rack: [] } });
    expect(await (await table.lobby('visitor', { kind: 'standings' })).read()).toMatchObject({ people: [], computer: [expect.any(Object)] });
});
