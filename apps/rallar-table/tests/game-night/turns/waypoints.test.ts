import { afterEach, assert, expect, it, vi } from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { openTable } from '../round-table.ts';

afterEach(() => {
    vi.useRealTimers();
});

it('reconnects one traveler to their own goal without disclosing either goal at timeout', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const table = await openTable('waypoints');
    table.event.title = 'Waypoints (30s) · Kai';
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'waypoints', turnSeconds: 30 });
    table.event.availableSeats = 0;
    const first = await table.connect('player-a', false);
    await first.read();
    const second = await table.connect('player-b', false);
    const { match } = await first.read();
    assert(isApiJsonObject(match) && isApiJsonObject(match.position));
    const secondView = await second.read();
    assert(isApiJsonObject(secondView.match) && isApiJsonObject(secondView.match.position));
    expect(secondView.match.position.goal).toBeTypeOf('number');
    expect(secondView.match.position.goal).not.toEqual(match.position.goal);
    first.send({ kind: 'turn', id: match.id, revision: 0, action: 1 });
    const current = await second.read();
    expect(current.match).toMatchObject({ position: { goal: secondView.match.position.goal, scores: [1, 0] } });
    const restored = await table.connect('player-b', false);
    expect(await restored.read()).toEqual(current);
    const tv = await table.connect('visitor', true);
    const publicView = await tv.read();
    expect(JSON.stringify(publicView)).not.toMatch(/"goal"|"deal"/);
    expect(publicView.match).toMatchObject({ position: { goals: [] } });
    await vi.advanceTimersByTimeAsync(30000);
    const ended = await tv.read();
    expect(ended.match).toMatchObject({ result: { winner: 0, reason: 'Time expired' }, position: { goals: [] } });
    expect((await restored.read()).match).toEqual(ended.match);
});
