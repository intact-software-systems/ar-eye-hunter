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

it('runs a private 30 second deployment and times out the disconnected player only once', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const table = await openTable('mist-patrol');
    table.event.title = 'Mist Patrol (30s) · Alex';
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'mist-patrol', turnSeconds: 30 });
    table.event.availableSeats = 0;
    const red = await table.connect('player-a', false);
    await red.read();
    const blue = await table.connect('player-b', false);
    const { match, turnDeadline } = await red.read();
    assert(isApiJsonObject(match));
    await blue.read();
    const spectator = await table.connect('visitor', true);
    await spectator.read();
    await vi.advanceTimersByTimeAsync(1000);
    const turn = { kind: 'turn', id: match.id, revision: 0 };
    red.send({ ...turn, action: 'deploy RRR' });
    expect(await red.read()).toMatchObject({ match, turnDeadline });
    red.send({ ...turn, action: 'deploy RTL' });
    const current = await red.read();
    expect(current.turnDeadline).toBe(Date.now() + 30000);
    expect(JSON.stringify(current)).toContain('Tide');
    const other = await blue.read();
    const tv = await spectator.read();
    expect(tv.match).toMatchObject({ revision: 1, history: ['Red deployed'] });
    expect(JSON.stringify([other, tv])).not.toMatch(/Lark|Tide|Reed|orders|RTL/);
    blue.socket.close();
    const resumed = await table.connect('player-b', false);
    expect((await resumed.read()).match).toEqual(other.match);
    resumed.socket.close();
    await vi.advanceTimersByTimeAsync(30000);
    const finished = await (await table.connect('player-a', false)).read();
    expect(finished.match).toMatchObject({ revision: 2, result: { winner: 0, reason: 'Time expired' } });
    expect(JSON.stringify(finished)).not.toMatch(/Lark|Tide|Reed|orders|RTL/);
    expect(await (await table.lobby('visitor', { kind: 'standings' })).read()).toMatchObject({ people: [{ wins: 1 }, { losses: 1 }], computer: [] });
});

it('finishes the untimed Easy table with separate standings', async () => {
    const table = await openTable('mist-patrol');
    table.event.mixed = true;
    table.event.availableSeats = 1;
    table.event.players = ['player-a'];
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'mist-patrol' });
    table.event.availableSeats = 0;
    const human = await table.connect('player-a', false);
    let current = await human.read();
    for (let revision = 0; revision < 42; revision += 2) {
        const { match } = current;
        assert(isApiJsonObject(match) && isApiJsonObject(match.position));
        if (match.result) {
            break;
        }
        const action = revision === 0 ? 'deploy LRT' : revision % 4 ? 'step B1 B2' : 'step B2 B1';
        human.send({ kind: 'turn', id: match.id, revision, action });
        current = await human.read();
        expect(current).not.toHaveProperty('turnDeadline');
        expect(JSON.stringify(current)).not.toMatch(/orders|deploy LRT/);
    }
    expect(current.match).toMatchObject({ result: { winner: 1 } });
    expect(await (await table.lobby('visitor', { kind: 'standings' })).read()).toMatchObject({ people: [], computer: [expect.any(Object)] });
});
