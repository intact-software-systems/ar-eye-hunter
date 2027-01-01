import { afterEach, expect, it, vi } from 'vitest';

import { createNightDisplay } from '../../../apps/rallar-game-night/server/night-display.ts';

afterEach(() => vi.unstubAllGlobals());

it('rechecks organizer access on each private read and publishes only current allowlisted tiles', async () => {
    const display = createNightDisplay('https://api.test');
    const screen = { kind: 'display', key: crypto.randomUUID() };
    const pending = await display.respond('display', screen);
    if (!pending || !('code' in pending) || typeof pending.code !== 'string') {
        throw new Error('Expected a pending display.');
    }
    const pair = {
        kind: 'pair',
        code: pending.code,
        lobbyId: 'lobby',
        principalId: 'host',
        sessionId: 'session',
        authorization: 'Bearer fixture'
    };
    const court = { groupId: 'board', activity: 'checkers', occurrence: 1, capacity: 2, availableSeats: 0 };
    const cards = { groupId: 'cards', activity: 'hearts', occurrence: 1, capacity: 4, availableSeats: 1 };
    const trivia = { groupId: 'party', activity: 'trivia', occurrence: 1, capacity: 6, availableSeats: 1 };
    const privateCourt = { ...court, groupId: 'hidden', activity: 'other' };
    const lobby = { applicationId: 'rallar-game-night', workspaceId: 'default', groupId: 'lobby' };
    let event = {
        principalId: 'host',
        isOrganizer: false,
        lobby,
        revision: 2,
        closesAt: Date.now() + 60_000,
        closed: false,
        courts: [{ ...court, accepted: 'player-agreed' }, cards, trivia, { ...trivia, groupId: 'small', capacity: 4 }, privateCourt],
        eveningPoints: 1,
        queue: null,
        proposals: [],
        offer: null,
        handover: null,
        lastExpiredOffer: null
    };
    vi.stubGlobal('fetch', async (url: string, request: RequestInit) => {
        const headers = new Headers(request.headers);
        if (
            url !== 'https://api.test/api/state/apps/rallar-game-night/workspaces/default/groups/lobby/event' ||
            headers.get('authorization') !== pair.authorization || headers.get('x-client-id') !== pair.principalId
        ) {
            return new Response(null, { status: 403 });
        }
        return Response.json(event);
    });
    expect(await display.respond('display', pair)).toEqual({ ok: false });
    const reaction = { ...pair, kind: 'react', reaction: 'cheer' };
    expect(await display.respond('display', { ...reaction, reaction: 'arrival' })).toEqual({ ok: false });
    expect(await display.respond('display', { ...reaction, reaction: 'private text' })).toEqual({ ok: false });
    expect(await display.respond('display', { ...reaction, lobbyId: 'other' })).toEqual({ ok: false });
    expect(await display.respond('display', { ...reaction, authorization: 'Bearer wrong' })).toEqual({ ok: false });
    event.isOrganizer = true;
    lobby.applicationId = 'elsewhere';
    expect(await display.respond('display', pair)).toEqual({ ok: false });
    lobby.applicationId = 'rallar-game-night';
    expect(await display.respond('display', pair)).toEqual({ ok: true });
    expect(await display.respond('display', pair)).toEqual({ ok: false });
    expect(await display.respond('display', { ...screen, kind: 'revoke' })).toEqual({ ok: false });
    expect(await display.respond('display', screen)).toEqual({
        status: 'live',
        tiles: [{ activity: 'checkers', round: 1, seats: 2, capacity: 2, result: 'player-agreed' }, {
            activity: 'hearts',
            round: 1,
            seats: 3,
            capacity: 4,
            result: null
        }, {
            activity: 'trivia',
            round: 1,
            seats: 5,
            capacity: 6,
            result: null
        }]
    });
    event = { ...event, revision: 3, courts: [{ ...court, occurrence: 2, availableSeats: 2 }] };
    expect(await display.respond('display', screen)).toEqual({
        status: 'live',
        tiles: [{ activity: 'checkers', round: 2, seats: 0, capacity: 2, result: null }]
    });
    expect(await display.respond('display', reaction)).toEqual({ ok: true });
    expect(await display.respond('display', screen)).toMatchObject({
        burst: { id: expect.any(String), reaction: 'cheer' }
    });
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 4000);
    try {
        expect(await display.respond('display', screen)).not.toHaveProperty('burst');
    }
    finally {
        now.mockRestore();
    }
    event.isOrganizer = false;
    expect(await display.respond('display', screen)).toEqual({ status: 'revoked' });
    event.isOrganizer = true;
    expect(await display.respond('display', screen)).toEqual({ status: 'revoked' });
});
