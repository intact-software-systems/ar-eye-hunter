import { once } from 'node:events';
import { createServer } from 'node:http';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';
import { WebSocket } from 'ws';

import type { GroupSnapshot } from '../../../packages/shared/api/group-types.ts';
import { createGroupSnapshotFixture } from '../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { attachTables } from '../server/attach-tables.ts';
import type { OfferResponse } from '../src/opponents/offer.ts';

const scope = { applicationId: 'rallar-table', workspaceId: 'default' };
const groupId = 'table';
const target = 'https://rallar.test';
const workspace = '/apps/rallar-table/workspaces/default';
let server: ReturnType<typeof createServer>;
const unavailable = { state: 'unavailable', offers: [] };
let snapshot: GroupSnapshot;

function table(joined = false): GroupSnapshot {
    const initial = createGroupSnapshotFixture({ ...scope, groupId, sessionIds: ['host', 'guest'] });
    return {
        ...initial,
        memberCount: joined ? 2 : 1,
        onlineMemberCount: joined ? 2 : 1,
        group: {
            ...initial.group,
            joinMode: 'invite-only',
            maxMembers: 2,
            maxSessionsPerMember: 1,
            activeMemberCount: joined ? 2 : 1,
            metadata: { gameId: 'reversi', rulesVersion: 1, playerCount: 2 }
        },
        members: joined ? initial.members : [initial.members[0], {
            ...initial.members[1],
            status: 'invited',
            updated: { ...initial.members[1].updated, atEpochMs: Date.now() },
            joined: null,
            removed: null,
            left: null,
            banned: null,
            invitedByPrincipalId: 'host',
            invitationExpiresAtEpochMs: Date.now() + 100000
        }],
        activeSessions: initial.activeSessions.slice(0, joined ? 2 : 1).map((session) => ({
            ...session,
            expiresAtEpochMs: Date.now() + 200000
        }))
    };
}

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    snapshot = table();
    vi.stubGlobal('fetch', async (url: string, request: RequestInit) => {
        const principalId = new Headers(request.headers).get('authorization')?.slice(7);
        if (url === target + '/api/parties' + workspace) {
            return Response.json({ scope, principalId, observedAtEpochMs: Date.now(), maxMembers: 4, party: null, invitations: [] });
        }
        const group = target + '/api/state' + workspace + '/groups/table';
        if (url === group + '/sessions/' + principalId + '/subscriptions') {
            return Response.json({ subscriptions: [] });
        }
        if (url === group) {
            return Response.json(snapshot, {
                headers: { 'Rallar-State-Source': 'durable', 'Rallar-Group-Revision': '1', 'Rallar-Presence-Revision': '2' }
            });
        }
        return new Response(null, { status: 403 });
    });
    server = createServer();
    attachTables(server, target);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
});

afterEach(async () => {
    server.close();
    await once(server, 'close');
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

async function request(principalId: string, kind: string, overrides = {}): Promise<OfferResponse> {
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Missing test server');
    }
    const host = '127.0.0.1:' + address.port;
    const socket = new WebSocket('ws://' + host + '/table-offers', { origin: 'http://' + host, handshakeTimeout: 1000 });
    await once(socket, 'open');
    const closed = once(socket, 'close');
    const messages: OfferResponse[] = [];
    socket.on('message', (frame) => messages.push(JSON.parse(frame.toString())));
    socket.send(
        JSON.stringify({ principalId, sessionId: principalId, authorization: 'Bearer ' + principalId, groupId, recipient: 'guest', kind, ...overrides })
    );
    await closed;
    expect(messages).toHaveLength(1);
    return messages[0];
}

it('lists the verified offer only for its named account and requires an active seat before acceptance', async () => {
    const sent = { state: 'sent', offers: [{ groupId, owner: 'host', authority: 'host', gameId: 'reversi', version: 1, expires: Date.now() + 100000 }] };
    expect(await request('host', 'send', { owner: 'other', gameId: 'chess' })).toEqual(sent);
    expect(await request('guest', 'list', { authorization: 'Bearer other' })).toEqual(unavailable);
    expect(await request('other', 'list')).toEqual({ state: 'sent', offers: [] });
    expect(await request('other', 'decline')).toEqual(unavailable);
    expect(await request('guest', 'cancel')).toEqual(unavailable);
    expect(await request('guest', 'status')).toEqual(unavailable);
    expect(await request('guest', 'accept')).toEqual(unavailable);
    expect(await request('guest', 'list')).toEqual(sent);
    snapshot = table(true);
    expect((await request('guest', 'accept')).state).toBe('accepted');
    expect((await request('host', 'cancel')).state).toBe('accepted');
    expect((await request('guest', 'accept')).state).toBe('accepted');
    expect((await request('host', 'status')).state).toBe('accepted');
    expect((await request('guest', 'list')).offers).toEqual([]);
});

it('refuses unverified senders, stale sessions, incorrect invitees and code rooms', async () => {
    expect(await request('host', 'send', { sessionId: 'expired' })).toEqual(unavailable);
    expect(await request('host', 'send', { recipient: 'other' })).toEqual(unavailable);
    snapshot = { ...snapshot, group: { ...snapshot.group, ownerPrincipalId: 'other' } };
    expect(await request('host', 'send')).toEqual(unavailable);
    snapshot = { ...snapshot, group: { ...snapshot.group, ownerPrincipalId: 'host', joinMode: 'code' } };
    expect(await request('host', 'send')).toEqual(unavailable);
    expect((await request('guest', 'list')).offers).toEqual([]);
});

it.each([['guest', 'decline', 'declined'], ['host', 'cancel', 'cancelled']])('keeps a %s decision final through retries', async (actor, kind, result) => {
    await request('host', 'send');
    expect((await request(actor, kind)).state).toBe(result);
    expect((await request('host', 'send')).state).toBe(result);
    expect((await request('host', 'status')).state).toBe(result);
    expect((await request('guest', 'list')).offers).toEqual([]);
    snapshot = table(true);
    expect((await request('guest', 'accept')).state).toBe(result);
});

it('expires at the Rallar invitation deadline even on a repeated send', async () => {
    await request('host', 'send');
    vi.setSystemTime(Date.now() + 100000);
    expect((await request('guest', 'list')).offers).toEqual([]);
    expect((await request('host', 'status')).state).toBe('expired');
    expect(await request('host', 'send')).toEqual(unavailable);
});

it('keeps a cancellation final during a pending Rallar seat check', async () => {
    await request('host', 'send');
    snapshot = table(true);
    const checking = Promise.withResolvers<void>();
    const proceed = Promise.withResolvers<void>();
    const read = fetch;
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
        if (url.endsWith('/groups/table')) {
            checking.resolve();
            await proceed.promise;
        }
        return read(url, options);
    });
    const accepting = request('guest', 'accept');
    await checking.promise;
    expect((await request('host', 'cancel')).state).toBe('cancelled');
    proceed.resolve();
    expect((await accepting).state).toBe('cancelled');
    expect((await request('host', 'status')).state).toBe('cancelled');
});

it('does not revive an old invitation past the discovery window even when Rallar still accepts it', async () => {
    snapshot = {
        ...snapshot,
        members: snapshot.members.map((member) =>
            member.status === 'invited'
                ? {
                    ...member,
                    invitationExpiresAtEpochMs: Date.now() + 600000
                }
                : member
        ),
        activeSessions: snapshot.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: Date.now() + 600000 }))
    };
    expect((await request('host', 'send')).offers[0].expires).toBe(Date.now() + 300000);
    vi.setSystemTime(Date.now() + 300000);
    expect(await request('host', 'send')).toEqual(unavailable);
});

it('keeps a waiting host discoverable only while polling and never revives a stale offer', async () => {
    await request('host', 'send');
    vi.setSystemTime(Date.now() + 8000);
    await request('host', 'status');
    vi.setSystemTime(Date.now() + 8000);
    expect((await request('guest', 'list')).offers).toHaveLength(1);
    vi.setSystemTime(Date.now() + 3000);
    expect((await request('guest', 'list')).offers).toHaveLength(0);
    expect((await request('host', 'status')).state).toBe('expired');
    snapshot = table(true);
    expect((await request('guest', 'accept')).state).toBe('expired');
});

it('requires the host to still hold an active player session when a guest accepts', async () => {
    await request('host', 'send');
    const joined = table(true);
    snapshot = { ...joined, onlineMemberCount: 1, activeSessions: joined.activeSessions.slice(1) };
    expect((await request('guest', 'accept')).state).toBe('unavailable');
});

it('keeps the verified referee choice from invitation to acceptance', async () => {
    const metadata = { gameId: 'reversi', rulesVersion: 'server-v1', playerCount: 2 };
    snapshot = { ...snapshot, group: { ...snapshot.group, metadata } };
    expect((await request('host', 'send')).offers[0]).toMatchObject({ authority: 'server', version: 1 });
    snapshot = table(true);
    expect(await request('guest', 'accept')).toEqual(unavailable);
    snapshot = { ...snapshot, group: { ...snapshot.group, metadata } };
    expect((await request('guest', 'accept')).state).toBe('accepted');
});
