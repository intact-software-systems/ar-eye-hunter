import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { createGroupSnapshotFixture } from '../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { verifyPlayer } from '../server/verify-player.ts';

const target = 'https://rallar.test';
const ticket = { groupId: 'table', sessionId: 'issued', principalId: 'friend', authorization: 'Bearer example' };
const path = target + '/api/state/apps/rallar-table/workspaces/default/groups/table';

function room() {
    const snapshot = createGroupSnapshotFixture({
        applicationId: 'rallar-table',
        workspaceId: 'default',
        groupId: 'table',
        sessionIds: ['creator', 'friend']
    });
    const session = { ...snapshot.activeSessions[1], sessionId: 'issued', expiresAtEpochMs: Date.now() + 60000 };
    return {
        ...snapshot,
        group: { ...snapshot.group, metadata: { gameId: 'ludo', rulesVersion: 1, playerCount: 4 }, maxMembers: 4, maxSessionsPerMember: 1 },
        activeSessions: [snapshot.activeSessions[0], session]
    };
}

function serve(snapshot: GroupSnapshot, source = 'durable') {
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
        // Workers reject this mode before sending even a direct request.
        if (options.redirect === 'error') {
            throw new TypeError('Invalid redirect value, must be one of "follow" or "manual"');
        }
        const headers = new Headers(options.headers);
        if (headers.get('authorization') !== ticket.authorization || headers.get('x-client-id') !== ticket.principalId) {
            return new Response(null, { status: 401 });
        }
        if (String(url) === path + '/sessions/issued/subscriptions') {
            return Response.json({ subscriptions: [] });
        }
        if (String(url) === path) {
            return Response.json(snapshot, {
                headers: {
                    'Rallar-State-Source': source,
                    'Rallar-Group-Revision': '1',
                    'Rallar-Presence-Revision': '2'
                }
            });
        }
        return new Response(null, { status: 403 });
    });
}
afterEach(() => vi.unstubAllGlobals());

it('verifies the active player and reads the owner and game with Cloudflare Workers fetch', async () => {
    serve(room());
    expect(await verifyPlayer(target, { ...ticket, owner: 'friend', count: 2 })).toEqual({
        groupId: 'table',
        principalId: 'friend',
        owner: 'creator',
        authority: 'server',
        gameId: 'ludo',
        version: 1,
        count: 4
    });
});

it.each(['session', 'snapshot'])('refuses a redirected %s read even if the destination would verify the player', async (redirected) => {
    serve(room());
    const available = fetch;
    vi.stubGlobal('fetch', async (url: string, request: RequestInit) => {
        const response = await available(url, request);
        const step = url === path ? 'snapshot' : 'session';
        if (step !== redirected || request.redirect !== 'manual') {
            return response;
        }
        // The redirect carries a valid body and revisions. Its status must still disqualify it.
        const headers = new Headers(response.headers);
        headers.set('Location', target + '/other');
        return new Response(response.body, { status: 307, headers });
    });
    expect(await verifyPlayer(target, ticket)).toBeUndefined();
});

it('refuses unissued sessions even when a development server allows a public group read', async () => {
    const snapshot = room();
    serve({ ...snapshot, activeSessions: snapshot.activeSessions.map((session) => ({ ...session, sessionId: session.principalId })) });
    expect(await verifyPlayer(target, { ...ticket, sessionId: 'friend' })).toBeUndefined();
});

it('refuses stale, expired and non-player seats', async () => {
    const snapshot = room();
    serve(snapshot, 'cache');
    expect(await verifyPlayer(target, ticket)).toBeUndefined();
    serve({ ...snapshot, activeSessions: snapshot.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: 60000 })) });
    expect(await verifyPlayer(target, ticket)).toBeUndefined();
    serve({ ...snapshot, members: snapshot.members.map((member) => member.principalId === 'friend' ? { ...member, role: 'spectator' } : member) });
    expect(await verifyPlayer(target, ticket)).toBeUndefined();
});

it('fails closed when the API is unavailable or the scoped snapshot is wrong', async () => {
    const snapshot = room();
    serve({ ...snapshot, group: { ...snapshot.group, groupId: 'different' } });
    expect(await verifyPlayer(target, ticket)).toBeUndefined();
    vi.stubGlobal('fetch', async () => {
        throw new Error('unavailable');
    });
    expect(await verifyPlayer(target, ticket)).toBeUndefined();
});

it.each(['session', 'snapshot'])('keeps an active seat after a transient %s read limit', async (limited) => {
    serve(room());
    const available = fetch;
    let throttled = false;
    vi.stubGlobal('fetch', async (url: string, request: RequestInit) => {
        if (!throttled && (url === path ? 'snapshot' : 'session') === limited) {
            throttled = true;
            return new Response(null, { status: 429 });
        }
        return available(url, request);
    });
    expect((await verifyPlayer(target, ticket))?.principalId).toBe('friend');
});

it('checks the issued session afresh if the group read was throttled', async () => {
    serve(room());
    const available = fetch;
    let revoked = false;
    vi.stubGlobal('fetch', async (url: string, request: RequestInit) => {
        if (url === path && !revoked) {
            revoked = true;
            return new Response(null, { status: 429 });
        }
        if (url !== path && revoked) {
            return new Response(null, { status: 401 });
        }
        return available(url, request);
    });
    expect(await verifyPlayer(target, ticket)).toBeUndefined();
});

it('reads the classic referee from the actual room regardless of the supplied ticket', async () => {
    const snapshot = room();
    const group = { ...snapshot.group, maxMembers: 2 };
    const metadata = { gameId: 'chess', rulesVersion: 1, playerCount: 2 };
    serve({ ...snapshot, group: { ...group, metadata } });
    expect(await verifyPlayer(target, { ...ticket, authority: 'server' })).toMatchObject({ authority: 'host' });
    serve({ ...snapshot, group: { ...group, metadata: { ...metadata, rulesVersion: 'server-v1' } } });
    expect(await verifyPlayer(target, { ...ticket, authority: 'host' })).toMatchObject({
        authority: 'server',
        gameId: 'chess',
        version: 1,
        count: 2,
        owner: 'creator'
    });
});
