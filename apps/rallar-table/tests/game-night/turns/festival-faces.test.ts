import { afterEach, assert, expect, it, vi } from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { openTable } from '../round-table.ts';

afterEach(() => {
    vi.useRealTimers();
});

it('keeps one deadline across Hide and rejoin, and conceals pending masks through timeout', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const table = await openTable('festival-faces');
    table.event.title = 'Festival Faces (30s) · Alex';
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'festival-faces', turnSeconds: 30 });
    table.event.availableSeats = 0;
    const red = await table.connect('player-a', false);
    await red.read();
    const blue = await table.connect('player-b', false);
    const { match, turnDeadline } = await red.read();
    assert(isApiJsonObject(match) && isApiJsonObject(match.position));
    const mask = match.position.preview;
    assert(Array.isArray(mask));
    const watch = await table.connect('visitor', true);
    const opening = await watch.read();
    expect((await blue.read()).match).toEqual(opening.match);
    expect(JSON.stringify(opening)).not.toMatch(/"deal"|"orders"|"preview"/);
    await vi.advanceTimersByTimeAsync(1000);
    const turn = { kind: 'turn', id: match.id, revision: 0, action: 'hide' };
    red.send({ ...turn, scores: [99, 0] });
    expect(await red.read()).toMatchObject({ match, turnDeadline });
    red.send(turn);
    const hidden = await red.read();
    expect(hidden).toMatchObject({ turnDeadline, match: { revision: 1, position: { placing: true } } });
    expect(JSON.stringify(hidden)).not.toContain(JSON.stringify(mask));
    const resumed = await table.connect('player-a', false);
    expect(await resumed.read()).toEqual(hidden);
    const submit = { ...turn, revision: 1, action: mask };
    resumed.send(submit);
    const committed = await resumed.read();
    expect(committed).toMatchObject({ turnDeadline: Date.now() + 30000, match: { revision: 2, position: { side: 1, scores: [0, 0] } } });
    resumed.send(submit);
    expect(await resumed.read()).toEqual(committed);
    await watch.read();
    const spectator = await watch.read();
    expect(spectator.match).toEqual(committed.match);
    expect(JSON.stringify(spectator)).not.toContain(JSON.stringify(mask));
    await blue.read();
    expect(await blue.read()).toMatchObject({ match: { position: { preview: mask } } });
    await vi.advanceTimersByTimeAsync(30000);
    const ended = await watch.read();
    expect(ended.match).toMatchObject({ result: { winner: 0, reason: 'Time expired' }, position: { comparisons: [] } });
    expect(JSON.stringify(ended)).not.toContain(JSON.stringify(mask));
    expect((await blue.read()).match).toEqual(ended.match);
});

it('the Easy opponent retains one feature through Hide while its next target stays private', async () => {
    const table = await openTable('festival-faces');
    table.event.mixed = true;
    table.event.players = ['player-a'];
    table.event.availableSeats = 1;
    await (await table.lobby('organizer')).read();
    table.event.availableSeats = 0;
    const human = await table.connect('player-a', false);
    const watcher = await table.connect('visitor', true);
    await watcher.read();
    let current = await human.read();
    for (let round = 0; round < 3; round++) {
        const { match } = current;
        assert(isApiJsonObject(match) && isApiJsonObject(match.position));
        const mask = match.position.preview;
        assert(Array.isArray(mask));
        const hide = { kind: 'turn', id: match.id, revision: 4 * round, action: 'hide' };
        human.send(hide);
        expect((await human.read()).match).toMatchObject({ revision: 4 * round + 1 });
        await watcher.read();
        human.send({ ...hide, revision: 4 * round + 1, action: mask });
        current = await human.read();
        const { match: seen } = await watcher.read();
        assert(isApiJsonObject(seen) && isApiJsonObject(seen.position) && Array.isArray(seen.position.comparisons));
        expect(seen.position.comparisons[round].masks[1][0]).toBe(mask[0]);
        expect(seen.position.scores).toEqual([10 * (round + 1), expect.any(Number)]);
        expect(JSON.stringify(seen)).not.toMatch(/"preview"|"deal"|"orders"/);
    }
    expect(current.match).toMatchObject({ revision: 12, result: expect.any(Object) });
});
