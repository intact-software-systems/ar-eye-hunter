import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { changeNearbyRoom, readNearbyRooms } from '@shared-web/browser/rooms/nearby/nearby-room-api.ts';
import { resetAuthSessionStorage, writeSession } from '@shared/api/auth.ts';

const scope = { applicationId: 'table', workspaceId: 'evening' };
const roomRef = { ...scope, groupId: 'host' };
const session = {
    clientId: 'host',
    username: 'visitor',
    sessionId: 'guest-session',
    accessToken: 'guest-test-only',
    expiresAtEpochMs: 60_000
};
const handle = 'a'.repeat(64);
const listing = { handle, label: 'Friday', available: true, expiresAtEpochMs: 30_000 };
const observation = { observedAtEpochMs: 25_000, rooms: [listing] };
const signal = new AbortController().signal;

afterEach(() => {
    resetAuthSessionStorage();
    vi.unstubAllGlobals();
});

it('browses before joining without transmitting an existing account and advertises only as the explicit room guest', async () => {
    writeSession({ ...session, clientId: 'account', accessToken: 'other-test-only' }, 'memory');
    const requestId = crypto.randomUUID();
    const request = { action: 'advertise', label: listing.label } as const;
    const active = { status: 'active', handle, expiresAtEpochMs: listing.expiresAtEpochMs };
    vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
        const headers = new Headers(options.headers);
        if (options.method === 'GET') {
            expect(path).toBe('/api/state/apps/table/workspaces/evening/nearby');
            expect(headers.has('authorization') || headers.has('x-client-id')).toBe(false);
            return Response.json(observation);
        }
        expect(path).toBe('/api/state/apps/table/workspaces/evening/groups/host/nearby/requests/' + requestId);
        expect(options.method).toBe('POST');
        expect(headers.get('x-client-id')).toBe(session.clientId);
        expect(headers.get('authorization')).toBe('Bearer ' + session.accessToken);
        expect(JSON.parse(String(options.body))).toEqual(request);
        return Response.json(active);
    });

    await expect(readNearbyRooms(scope, signal)).resolves.toEqual(observation);
    await expect(changeNearbyRoom({ roomRef, session, requestId, request, signal })).resolves.toEqual(active);
});

it('rejects a whole listing on leaked private state, ambiguous identity, invalid display data or unbounded results', async () => {
    const overLimit = Array.from({ length: 21 }, (_, i) => ({ ...listing, handle: i.toString(16).padStart(64, '0') }));
    for (
        const rooms of [
            [{ ...listing, roomRef }],
            [listing, { ...listing, available: false }],
            [{ ...listing, expiresAtEpochMs: -1 }],
            [{ ...listing, label: 'Host\u202e' }],
            [{ ...listing, handle: 'not-a-handle' }],
            overLimit
        ]
    ) {
        vi.stubGlobal('fetch', async () => Response.json({ ...observation, rooms }));
        await expect(readNearbyRooms(scope, signal)).rejects.toThrow(TypeError);
    }
});

it('requires an exact server observation with a valid timestamp', async () => {
    for (const response of [[listing], { rooms: [listing] }, { ...observation, observedAtEpochMs: -1 }, { ...observation, roomRef }]) {
        vi.stubGlobal('fetch', async () => Response.json(response));
        await expect(readNearbyRooms(scope, signal)).rejects.toThrow(TypeError);
    }
});

it('preserves rate limit failures and refuses malformed lease replies', async () => {
    const requestId = crypto.randomUUID();
    const request = { action: 'renew', handle } as const;
    const change = { roomRef, session, requestId, request, signal };
    vi.stubGlobal('fetch', async () => new Response(null, { status: 429 }));
    await expect(changeNearbyRoom(change)).rejects.toMatchObject({ status: 429 });

    vi.stubGlobal('fetch', async () => Response.json({ status: 'active', handle }));
    await expect(changeNearbyRoom(change)).rejects.toThrow(TypeError);
});
