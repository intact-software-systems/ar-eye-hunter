import { afterEach, assert, expect, it, vi } from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { openTable } from '../round-table.ts';

afterEach(() => {
    vi.useRealTimers();
});

it('restores only the active cargo after a reconnect and masks it at timeout', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const table = await openTable('word-ferries');
    table.event.title = 'Word Ferries (30s) · Bo';
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'word-ferries', turnSeconds: 30 });
    table.event.availableSeats = 0;
    const red = await table.connect('player-a', false);
    await red.read();
    const blue = await table.connect('player-b', false);
    const { match } = await red.read();
    assert(isApiJsonObject(match) && isApiJsonObject(match.position));
    expect(match.position.rack).toHaveLength(8);
    expect((await blue.read()).match).toMatchObject({ position: { rack: '' } });
    red.send({ kind: 'turn', id: match.id, revision: 0, action: 'pass' });
    const next = await blue.read();
    expect(next.match).toMatchObject({ position: { rack: expect.stringMatching(/^[A-Z]{8}$/) } });
    expect((await red.read()).match).toMatchObject({ position: { rack: '' } });
    const restored = await table.connect('player-b', false);
    expect(await restored.read()).toEqual(next);
    const tv = await table.connect('visitor', true);
    const publicView = await tv.read();
    expect(publicView.match).toMatchObject({ history: ['Red · pass'], position: { rack: '' } });
    expect(JSON.stringify(publicView)).not.toContain('"deal"');
    await vi.advanceTimersByTimeAsync(30000);
    const ended = await tv.read();
    expect(ended.match).toMatchObject({ result: { winner: 0, reason: 'Time expired' }, position: { rack: '' } });
    expect((await restored.read()).match).toEqual(ended.match);
});
