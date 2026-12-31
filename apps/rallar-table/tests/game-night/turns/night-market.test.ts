import { afterEach, assert, expect, it, vi } from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { openTable } from '../round-table.ts';

afterEach(() => {
    vi.useRealTimers();
});

it('resumes a sold stall with one payment and only refreshes the deadline after a legal trade', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const table = await openTable('night-market');
    table.event.title = 'Night Market (30s) · Bea';
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'night-market', turnSeconds: 30 });
    table.event.availableSeats = 0;
    const red = await table.connect('player-a', false);
    await red.read();
    const blue = await table.connect('player-b', false);
    const { match } = await blue.read();
    assert(isApiJsonObject(match));
    const order = { kind: 'turn', id: match.id, revision: 0, action: 1 };
    red.send(order);
    const sold = await blue.read();
    expect(sold.match).toMatchObject({ revision: 1, position: { scores: [3, 0], stock: [1, 2] } });
    await vi.advanceTimersByTimeAsync(1000);
    blue.send({ ...order, revision: 1 });
    expect(await blue.read()).toEqual(sold);
    const restored = await table.connect('player-a', false);
    const resumed = await restored.read();
    expect(resumed.match).toEqual(sold.match);
    restored.send(order);
    expect(await restored.read()).toEqual(resumed);
    blue.send({ ...order, revision: 1, action: 0 });
    const next = await blue.read();
    expect(next).toMatchObject({ turnDeadline: Date.now() + 30000, match: { position: { day: 2, side: 1, scores: [3, 0] } } });
    blue.send({ ...order, revision: 2 });
    expect((await blue.read()).match).toMatchObject({ position: { scores: [3, 1] } });
});
