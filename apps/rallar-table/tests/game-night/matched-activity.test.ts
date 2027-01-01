import { expect, it } from 'vitest';

import { verifyRound } from '../../server/verify-round.ts';
import { openTable } from './round-table.ts';

it.each([
    'checkers',
    'four-in-a-row',
    'black-hole',
    'stigespill',
    'stigespill-tactical',
    'sugoroku',
    'mist-patrol',
    'festival-faces',
    'ridge-lines',
    'night-market',
    'waypoints',
    'lantern-case',
    'word-ferries',
    'signal-runs',
    'harbor-tiles',
    'hex',
    'reversi',
    'battleship'
])(
    'opens the agreed game %s even when a host names another game in the lobby title',
    async (activity) => {
        const table = await openTable(activity === 'battleship' ? 'checkers' : 'battleship');
        table.event.matchedActivity = activity;
        const organizer = await table.lobby('organizer');
        expect(await organizer.read()).toEqual({ game: activity });
    }
);

it('rejects an unsupported match instead of starting the private game named in the title', async () => {
    const table = await openTable('checkers');
    table.event.matchedActivity = 'hex-blitz';
    const organizer = await table.lobby('organizer');
    expect(await organizer.read()).toEqual({ closed: 4001 });
});

it.each(['four-in-a-row', 'hex', 'reversi', 'battleship'].flatMap((game) => [true, false].map((watch) => ({ game, watch }))))(
    'verifies the requested game against $game for watch=$watch',
    async ({ game, watch }) => {
        const table = await openTable('checkers');
        table.event.matchedActivity = game;
        table.event.availableSeats = 0;
        const principalId = watch ? 'visitor' : 'player-a';
        const ticket = {
            principalId,
            authorization: 'Bearer fixture-' + principalId,
            sessionId: 'session-' + principalId,
            lobbyId: 'night',
            groupId: 'court',
            occurrence: 1,
            watch
        };
        const target = 'https://rallar.test';
        expect(await verifyRound(target, { ...ticket, game: 'checkers' })).toBe(4001);
        expect(await verifyRound(target, { ...ticket, game })).toMatchObject({ kind: 'court', game });
    }
);

it('pins the selected game through rename, reconnect and rotation even if the ticket requests the other game', async () => {
    const table = await openTable('checkers');
    table.event.courtActivity = 'hex';
    table.event.title = 'Friday friends';
    expect(await (await table.lobby('organizer')).read()).toMatchObject({ game: 'checkers' });
    table.event.availableSeats = 0;
    expect(await (await table.connect('visitor', true)).read()).toEqual({ closed: 4001 });
    expect(await (await table.connect('player-a', false)).read()).toEqual({ closed: 4001 });
    const player = await table.connect('player-a', false, { game: 'hex' });
    expect(await player.read()).toMatchObject({ game: 'hex', ready: 1 });
    table.event.title = 'Battleship · Renamed';
    expect(await (await table.lobby('visitor')).read()).toMatchObject({ game: 'checkers' });
    expect(await (await table.connect('visitor', true, { game: 'hex' })).read()).toMatchObject({ game: 'hex' });
    table.event.occurrence++;
    table.event.courtActivity = 'checkers';
    expect(await (await table.connect('visitor', true, { game: 'hex' })).read()).toEqual({ closed: 4001 });
    expect(await (await table.connect('player-b', false)).read()).toMatchObject({ game: 'checkers' });
});

it('rejects unsupported court variants even with a recognized title', async () => {
    const table = await openTable('checkers');
    table.event.courtActivity = 'hex-blitz';
    expect(await (await table.lobby('organizer')).read()).toEqual({ closed: 4001 });
});

it('recognizes a four-seat Hearts court but refuses a Table board or spectator for it', async () => {
    const table = await openTable('checkers');
    table.event.courtActivity = 'hearts';
    expect(await (await table.lobby('organizer')).read()).toEqual({ closed: 4001 });
    table.event.courtCapacity = 4;
    expect(await (await table.lobby('organizer')).read()).toMatchObject({ game: 'checkers' });
    table.event.availableSeats = 0;
    expect(await (await table.connect('visitor', true)).read()).toEqual({ closed: 4001 });
    expect(await (await table.connect('player-a', false)).read()).toEqual({ closed: 4001 });
});

it('retains only the agreed pair after both tables switch to the same activity and the lobby is renamed', async () => {
    const table = await openTable('checkers');
    table.event.courtActivity = 'ridge-lines';
    table.event.title = 'Friday night';
    const opening = await (await table.lobby('organizer')).read();
    expect(opening.rotation).toEqual(['checkers', 'ridge-lines']);
    table.event.courtActivity = 'checkers';
    table.event.occurrence++;
    table.event.title = 'Checkers + Hex · Jo';
    const resumed = await (await table.lobby('organizer')).read();
    expect(resumed.rotation).toEqual(opening.rotation);
});

it('restores the original rotation from the Table title after a referee restart on duplicated courts', async () => {
    const table = await openTable('checkers');
    table.event.courtActivity = 'checkers';
    table.event.occurrence++;
    table.event.title = 'Waypoints + Checkers · Bo';
    expect(await (await table.lobby('organizer')).read()).toMatchObject({ game: 'checkers', rotation: ['waypoints', 'checkers'] });
});
