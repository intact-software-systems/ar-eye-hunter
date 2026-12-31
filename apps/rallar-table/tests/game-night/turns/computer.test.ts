import { assert, expect, it } from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { openTable } from '../round-table.ts';

it.each(
    [
        { game: 'lantern-case', action: 6, revisions: [0], end: 4 },
        { game: 'word-ferries', action: 'pass', revisions: [0, 2, 4, 6, 8, 10], end: 12 },
        { game: 'ridge-lines', action: 0, revisions: [0, 3, 4, 7, 8, 11, 12, 15], end: 16 },
        { game: 'night-market', action: 0, revisions: [0, 3, 4, 7, 8, 11], end: 12 },
        { game: 'waypoints', action: 0, revisions: [0, 2, 4, 6, 8, 10, 12, 14], end: 16 }
    ] as const
)('human and computer finish $game with one result and no pending actions', async ({ game, action, revisions, end }) => {
    const table = await openTable(game);
    table.event.mixed = true;
    table.event.players = ['player-a'];
    table.event.availableSeats = 1;
    await (await table.lobby('organizer')).read();
    table.event.availableSeats = 0;
    const human = await table.connect('player-a', false);
    let current = await human.read();
    for (const revision of revisions) {
        const { match } = current;
        assert(isApiJsonObject(match));
        expect(match).toMatchObject({ revision, position: { side: 0 } });
        human.send({ kind: 'turn', id: match.id, revision, action });
        current = await human.read();
    }
    expect(current.match).toMatchObject({ revision: end, result: expect.any(Object) });
    expect(await (await table.lobby('visitor', { kind: 'standings' })).read()).toMatchObject({ people: [], computer: [expect.any(Object)] });
});
