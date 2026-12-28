import { expect, it } from 'vitest';

import { verifyRound } from '../../server/verify-round.ts';
import { openTable } from './round-table.ts';

it('opens the agreed game even when a host names another game in the lobby title', async () => {
    const table = await openTable('battleship');
    table.event.matchedActivity = 'checkers';
    const organizer = await table.lobby('organizer');
    expect(await organizer.read()).toEqual({ game: 'checkers' });
});

it('rejects an unsupported match instead of starting the private game named in the title', async () => {
    const table = await openTable('checkers');
    table.event.matchedActivity = 'hex';
    const organizer = await table.lobby('organizer');
    expect(await organizer.read()).toEqual({ closed: 4001 });
});

it.each([true, false])('verifies the requested game against the matched activity for watch=%s', async (watch) => {
    const table = await openTable('checkers');
    table.event.matchedActivity = 'checkers';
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
    expect(await verifyRound(target, { ...ticket, game: 'hex' })).toBe(4001);
    expect(await verifyRound(target, { ...ticket, game: 'checkers' })).toMatchObject({ kind: 'court', game: 'checkers' });
});
