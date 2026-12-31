import { afterEach, assert, expect, it, vi } from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { openTable } from './round-table.ts';

afterEach(() => {
    vi.useRealTimers();
});

it('keeps the die and deadline on a route choice, renews after a skipped opponent and scores one disconnect loss', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    using dice = vi.spyOn(crypto, 'getRandomValues').mockImplementation((bytes) => {
        assert(bytes instanceof Uint8Array);
        bytes.fill(2);
        return bytes;
    });
    const table = await openTable('sugoroku');
    table.event.title = 'Sugoroku (30s) · Alex';
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'sugoroku', turnSeconds: 30 });
    table.event.availableSeats = 0;
    const red = await table.connect('player-a', false);
    await red.read();
    const blue = await table.connect('player-b', false);
    const { match, turnDeadline } = await red.read();
    assert(isApiJsonObject(match));
    await blue.read();
    await vi.advanceTimersByTimeAsync(2000);
    const turn = { kind: 'turn', id: match.id, revision: 0, action: 'roll' };
    red.send({ ...turn, die: 5 });
    expect(await red.read()).toMatchObject({ match, turnDeadline });
    red.send(turn);
    const pending = await red.read();
    expect(pending).toMatchObject({ turnDeadline, match: { revision: 1, position: { side: 0, die: 3, choosing: true } } });
    expect((await blue.read()).match).toEqual(pending.match);
    red.send({ ...turn, revision: 1, action: 'ridge' });
    expect(await blue.read()).toMatchObject({ turnDeadline: Date.now() + 30000, match: { position: { side: 1, resting: [true, false] } } });
    blue.send({ ...turn, revision: 2 });
    await blue.read();
    await vi.advanceTimersByTimeAsync(2000);
    blue.send({ ...turn, revision: 3, action: 'river' });
    const again = await blue.read();
    expect(again).toMatchObject({ turnDeadline: Date.now() + 30000, match: { position: { side: 1, choosing: false, resting: [false, false] } } });
    blue.send({ ...turn, revision: 4 });
    const choice = await blue.read();
    blue.socket.close();
    const restored = await table.connect('player-b', false);
    expect(await restored.read()).toEqual(choice);
    restored.socket.close();
    await vi.advanceTimersByTimeAsync(30000);
    const final = await (await table.connect('player-b', false)).read();
    expect(final.match).toMatchObject({ revision: 6, result: { winner: 0, reason: 'Time expired' } });
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toMatchObject({ people: [{ wins: 1 }, { losses: 1 }], computer: [] });
});

it('finishes an Easy reply and records only a computer result', async () => {
    const table = await openTable('sugoroku');
    table.event.mixed = true;
    table.event.players = ['player-a'];
    table.event.availableSeats = 1;
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'sugoroku' });
    table.event.availableSeats = 0;
    const player = await table.connect('player-a', false);
    let { match } = await player.read();
    assert(isApiJsonObject(match));
    for (let step = 0; step < 48 && !match.result; step++) {
        player.send({ kind: 'turn', id: match.id, revision: match.revision, action: step % 2 ? 'river' : 'roll' });
        const next = await player.read();
        assert(isApiJsonObject(next.match));
        match = next.match;
        if (!match.result) {
            expect(match).toMatchObject({ position: { side: 0, choosing: step % 2 === 0 } });
        }
    }
    expect(match.result).toMatchObject({ reason: expect.stringContaining('Summit') });
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toMatchObject({ people: [], computer: [expect.any(Object)] });
});
