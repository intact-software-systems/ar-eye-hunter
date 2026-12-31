import { afterEach, assert, expect, it, vi } from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { openTable } from '../round-table.ts';

afterEach(() => {
    vi.useRealTimers();
});

it('refreshes the last investigator’s clock per new lead and never discloses notes on timeout', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const table = await openTable('lantern-case');
    table.event.title = 'Lantern Case (30s) · Jo';
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'lantern-case', turnSeconds: 30 });
    table.event.availableSeats = 0;
    const red = await table.connect('player-a', false);
    await red.read();
    const blue = await table.connect('player-b', false);
    const { match } = await blue.read();
    assert(isApiJsonObject(match));
    red.send({ kind: 'turn', id: match.id, revision: 0, action: 6 });
    await blue.read();
    await vi.advanceTimersByTimeAsync(5000);
    const inspect = { kind: 'turn', id: match.id, revision: 1, action: 0 };
    blue.send(inspect);
    const turn = await blue.read();
    expect(turn).toMatchObject({ turnDeadline: Date.now() + 30000, match: { revision: 2, position: { side: 1, notes: [{ lead: 0 }] } } });
    await vi.advanceTimersByTimeAsync(1000);
    blue.send({ ...inspect, revision: 2 });
    expect(await blue.read()).toEqual(turn);
    const restored = await table.connect('player-b', false);
    expect(await restored.read()).toEqual(turn);
    const tv = await table.connect('visitor', true);
    const publicView = await tv.read();
    expect(publicView.match).toMatchObject({ history: ['Red sealed a conclusion', 'Blue investigated'], position: { notes: [], correct: [] } });
    expect(JSON.stringify(publicView)).not.toMatch(/"deal"|"answer"|"orders"|"seals"|"inspections"/);
    await vi.advanceTimersByTimeAsync(29000);
    const ended = await tv.read();
    expect(ended.match).toMatchObject({ result: { winner: 0, reason: 'Time expired' }, position: { notes: [], correct: [] } });
    expect((await restored.read()).match).toEqual(ended.match);
});
