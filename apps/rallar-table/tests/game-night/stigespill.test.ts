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

it('keeps one Tactical deadline through the roll, retries and disconnect, then scores one loss', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const table = await openTable('stigespill-tactical');
    table.event.title = 'Stigespill Tactical (30s) · Alex';
    const lobby = await table.lobby('organizer');
    expect(await lobby.read()).toEqual({ game: 'stigespill-tactical', turnSeconds: 30 });
    table.event.availableSeats = 0;
    const red = await table.connect('player-a', false);
    await red.read();
    const blue = await table.connect('player-b', false);
    const { match, turnDeadline } = await red.read();
    await blue.read();
    assert(isApiJsonObject(match));
    expect(turnDeadline).toBe(Date.now() + 30000);
    await vi.advanceTimersByTimeAsync(5000);
    const turn = { kind: 'turn', id: match.id, revision: 0, action: -1 };
    for (const invalid of [{ ...turn, action: 6 }, { ...turn, action: { die: 6 } }, { ...turn, die: 6 }]) {
        red.send(invalid);
        expect(await red.read()).toMatchObject({ match, turnDeadline });
    }
    red.send(turn);
    const pending = await red.read();
    expect(pending).toMatchObject({ turnDeadline, match: { revision: 1, position: { side: 0, choosing: true, die: expect.any(Number) } } });
    const other = await blue.read();
    expect(other.match).toEqual(pending.match);
    await vi.advanceTimersByTimeAsync(5000);
    for (const retry of [turn, { ...turn, revision: 1 }, { ...turn, action: 0 }]) {
        red.send(retry);
        expect(await red.read()).toEqual(pending);
    }
    red.socket.close();
    expect(await blue.read()).toMatchObject({ paused: true, turnDeadline });
    await vi.advanceTimersByTimeAsync(20000);
    const final = await blue.read();
    expect(final.match).toMatchObject({ revision: 2, result: { winner: 1, reason: 'Time expired' } });
    const restored = await table.connect('player-a', false);
    expect((await restored.read()).match).toEqual(final.match);
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toMatchObject({ people: [{ wins: 1 }, { losses: 1 }], computer: [] });
});

for (const [game, title] of [['stigespill', 'Stigespill Classic'], ['stigespill-tactical', 'Stigespill Tactical']] as const) {
    it(game + ' resets the clock after Easy finishes its entire reply and scores only the computer table', async () => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        const table = await openTable(game);
        table.event.title = title + ' (30s) · Alex';
        table.event.mixed = true;
        table.event.availableSeats = 1;
        table.event.players = ['player-a'];
        const lobby = await table.lobby('organizer');
        expect(await lobby.read()).toEqual({ game, turnSeconds: 30 });
        table.event.availableSeats = 0;
        const player = await table.connect('player-a', false);
        const { match, turnDeadline } = await player.read();
        assert(isApiJsonObject(match));
        await vi.advanceTimersByTimeAsync(2000);
        const turn = { kind: 'turn', id: match.id, revision: 0, action: -1 };
        player.send(turn);
        if (game === 'stigespill-tactical') {
            expect(await player.read()).toMatchObject({ turnDeadline, match: { revision: 1 } });
            await vi.advanceTimersByTimeAsync(3000);
            player.send({ ...turn, revision: 1, action: 1 });
        }
        const reply = await player.read();
        expect(reply).toMatchObject({
            turnDeadline: Date.now() + 30000,
            match: { revision: game === 'stigespill' ? 2 : 4, position: { side: 0, choosing: false } }
        });
        player.send(turn);
        expect(await player.read()).toEqual(reply);
        await vi.advanceTimersByTimeAsync(30000);
        expect((await player.read()).match).toMatchObject({ result: { winner: 1 } });
        const standings = await table.lobby('visitor', { kind: 'standings' });
        expect(await standings.read()).toMatchObject({ people: [], computer: [{ losses: 1 }] });
    });
}
