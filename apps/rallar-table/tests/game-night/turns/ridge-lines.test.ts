import { afterEach, assert, expect, it, vi } from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { openTable } from '../round-table.ts';

afterEach(() => {
    vi.useRealTimers();
});

it('starts a fresh clock when the last mover opens the next round and ignores a retried order', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const table = await openTable('ridge-lines');
    table.event.title = 'Ridge Lines (30s) · Alex';
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'ridge-lines', turnSeconds: 30 });
    table.event.availableSeats = 0;
    const red = await table.connect('player-a', false);
    await red.read();
    const blue = await table.connect('player-b', false);
    const { match } = await blue.read();
    assert(isApiJsonObject(match));
    const watcher = await table.connect('visitor', true);
    await watcher.read();
    red.send({ kind: 'turn', id: match.id, revision: 0, action: 0 });
    await blue.read();
    await watcher.read();
    await vi.advanceTimersByTimeAsync(5000);
    const order = { kind: 'turn', id: match.id, revision: 1, action: 1 };
    blue.send(order);
    const reply = await blue.read();
    expect(reply).toMatchObject({ turnDeadline: Date.now() + 30000, match: { revision: 2, position: { round: 2, side: 1 } } });
    expect((await watcher.read()).match).toEqual(reply.match);
    await vi.advanceTimersByTimeAsync(2000);
    blue.send(order);
    expect(await blue.read()).toEqual(reply);
    const restored = await table.connect('player-b', false);
    expect(await restored.read()).toEqual(reply);
});
