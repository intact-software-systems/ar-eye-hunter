import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { AuthSession } from '@shared/api/api-config.ts';
import { validateAuthoritativeGroupSnapshot } from '@shared/api/authoritative-state-validation.ts';
import {
    requireEpoch,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { FriendsRequest } from '@shared/api/friends/friends-request.ts';
import { decodeMatchmakingMutationResult, type MatchmakingRequest } from '@shared/api/matchmaking/matchmaking-request.ts';
import { decodeMatchmakingSnapshot, type MatchmakingState } from '@shared/api/matchmaking/matchmaking-snapshot.ts';
import type { PartyRequest } from '@shared/api/parties/party-request.ts';
import type {
    ConnectClientSessionRequest,
    UpsertClientInstanceRequest,
    UpsertClientPrincipalRequest
} from '@shared/api/state-types.ts';

import {
    createPGliteTracedRallarServer,
    issueTracedTestSession,
    type PGliteTracedRallarServer
} from '../db/pglite-traced-rallar-test-runtime.ts';

interface ChangeInput {
    readonly requestId: string;
    readonly request: MatchmakingRequest;
}

const base = '/api/matchmaking/apps/game/workspaces/default';

test('default API matches two authenticated accounts, replays requests and exposes one committed room', async () => {
    const server = await createPGliteTracedRallarServer();
    try {
        const alice = await issueTracedTestSession(server.rallar.runtime, 'alice');
        const admin = await issueTracedTestSession(server.rallar.runtime, 'admin');
        const first = await change(server, alice, { requestId: 'matchmaking-start-alice', request: { action: 'start', searchId: 'search-alice' } });
        assert.deepEqual(
            await change(server, alice, { requestId: 'matchmaking-start-alice', request: { action: 'start', searchId: 'search-alice' } }),
            first
        );
        assert.equal((await read(server, alice)).state.status, 'searching');
        await change(server, admin, { requestId: 'matchmaking-start-admin', request: { action: 'start', searchId: 'search-admin' } });
        assert.equal((await read(server, alice)).state.status, 'confirming');
        await change(server, alice, { requestId: 'matchmaking-confirm-alice', request: { action: 'confirm', searchId: 'search-alice' } });
        assert.equal((await read(server, admin)).state.status, 'confirming');
        await change(server, admin, { requestId: 'matchmaking-confirm-admin', request: { action: 'confirm', searchId: 'search-admin' } });
        const matched = (await read(server, alice)).state;
        assert.equal(matched.status, 'matched');
        assert.deepEqual((await read(server, admin)).state, { ...matched, searchId: 'search-admin' });
        const response = await server.app.request(`/api/state/apps/game/workspaces/default/groups/${matched.roomRef.groupId}`, { headers: headers(alice) });
        assert.equal(response.status, 200);
        const room = requireRecord(await response.json(), 'Room response');
        validateAuthoritativeGroupSnapshot(room);
        assert.deepEqual(room.members.map((member) => member.principalId).sort(), ['admin', 'alice']);
        assert.equal(room.group.maxMembers, 2);
        const other = await server.app.request('/api/matchmaking/apps/other/workspaces/default', { headers: headers(alice) });
        assert.equal(decodeMatchmakingSnapshot(await other.json()).state.status, 'idle');
    }
    finally {
        await server.stop();
    }
});

test('two whole parties confirm privately and recover their original sides through the room API', async () => {
    const server = await createPGliteTracedRallarServer({
        stateApi: { strictReadAuthorization: true },
        matchmaking: {
            policiesByApplication: {
                game: { players: 2, opposingPartySizes: [2], searchTimeoutMs: 120000, confirmationTimeoutMs: 30000, maxSearching: 16 }
            }
        }
    });
    try {
        const outsider = await issueTracedTestSession(server.rallar.runtime, 'alice');
        const first = await registerPlayer(server, 'first');
        const second = await registerPlayer(server, 'second');
        const third = await registerPlayer(server, 'third');
        const fourth = await registerPlayer(server, 'fourth');
        await searchAsParty(server, first, second);
        assert.equal((await read(server, second)).state.status, 'searching');
        await searchAsParty(server, third, fourth);
        assert.equal((await read(server, outsider)).state.status, 'idle');

        const sessions = [first, second, third, fourth];
        const proposal = (await read(server, first)).state;
        assert.equal(proposal.status, 'confirming');
        const sides = new Map(proposal.players.map((player) => [player.principalId, player.matchSide]));
        assert.deepEqual(new Set(sides.keys()), new Set(sessions.map((session) => session.clientId)));
        assert.deepEqual(new Set(sides.values()), new Set(['a', 'b']));
        assert.equal(sides.get(first.clientId), sides.get(second.clientId));
        assert.equal(sides.get(third.clientId), sides.get(fourth.clientId));
        for (const session of sessions) {
            const current: MatchmakingState = session === first ? proposal : (await read(server, session)).state;
            assert.equal(current.status, 'confirming');
            assert.deepEqual(new Map(current.players.map((player) => [player.principalId, player.matchSide])), sides);
            await change(server, session, {
                requestId: `matchmaking-confirm-${session.username}`,
                request: { action: 'confirm', searchId: current.searchId }
            });
        }
        const matched = (await read(server, first)).state;
        assert.equal(matched.status, 'matched');
        const path = `/api/state/apps/game/workspaces/default/groups/${matched.roomRef.groupId}`;
        const denied = await server.app.request(path, { headers: headers(outsider) });
        assert.equal(denied.status, 403);
        assert.equal((await denied.text()).includes('matchSide'), false);
        for (const session of sessions) {
            const response = await server.app.request(path, { headers: headers(session) });
            assert.equal(response.status, 200);
            const body = await response.text();
            assert.equal(body.includes('private-party-'), false);
            assert.equal(sessions.some((player) => body.includes(player.accessToken)), false);
            const room = requireRecord(JSON.parse(body), 'Matched room');
            validateAuthoritativeGroupSnapshot(room);
            assert.deepEqual(new Map(room.members.map((member) => [member.principalId, member.matchSide])), sides);
        }
    }
    finally {
        await server.stop();
    }
}, 15000);

async function registerPlayer(server: PGliteTracedRallarServer, username: string): Promise<AuthSession> {
    const credentials = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password: crypto.randomUUID() })
    };
    const registration = await server.app.request(`/api/auth/register/requests/matchmaking-register-${username}`, credentials);
    assert.equal(registration.status, 201);
    const login = await server.app.request(`/api/auth/login/requests/matchmaking-login-${username}`, credentials);
    assert.equal(login.status, 200);
    const { clientId, sessionId, accessToken, expiresAtEpochMs } = requireRecord(await login.json(), 'Login');
    requireString(clientId, 'Account');
    requireString(sessionId, 'Session');
    requireString(accessToken, 'Access token');
    requireEpoch(expiresAtEpochMs, 'Session expiry');
    const session = { username, clientId, sessionId, accessToken, expiresAtEpochMs };
    const client = `/api/state/apps/game/workspaces/default/clients/${clientId}`;
    const instance = `${client}/instances/browser`;
    async function put(path: string, body: UpsertClientPrincipalRequest | UpsertClientInstanceRequest | ConnectClientSessionRequest) {
        const response = await server.app.request(`${path}/requests/${crypto.randomUUID()}`, {
            method: 'PUT',
            headers: headers(session),
            body: JSON.stringify(body)
        });
        assert.equal(response.status, 200);
    }
    await put(`${client}/principal`, { username, status: 'active' });
    await put(instance, { status: 'active', platform: 'server' });
    await put(`${instance}/sessions/${sessionId}`, { generationId: crypto.randomUUID(), presenceState: 'online', transport: 'http' });
    return session;
}

async function searchAsParty(server: PGliteTracedRallarServer, leader: AuthSession, partner: AuthSession) {
    const ref = { applicationId: 'game', workspaceId: 'default', partyId: `private-party-${leader.username}` };
    const invitationId = crypto.randomUUID();
    async function apply(session: AuthSession, request: FriendsRequest | PartyRequest) {
        const path = 'intent' in request ? '/api/parties/apps/game/workspaces/default' : '/api/friends';
        const response = await server.app.request(`${path}/requests/${crypto.randomUUID()}`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify(request)
        });
        assert.equal(response.status, 200);
        const result = requireRecord(await response.json(), 'Party preparation');
        assert.equal(result.status, 'applied', String(result.code));
    }
    await apply(leader, { action: 'request', username: partner.username });
    await apply(partner, { action: 'accept', principalId: leader.clientId });
    await apply(leader, { ref, expectedRosterRevision: null, intent: { action: 'create' } });
    await apply(leader, { ref, expectedRosterRevision: 0, intent: { action: 'invite', principalId: partner.clientId, invitationId } });
    await apply(partner, { ref, expectedRosterRevision: null, intent: { action: 'accept', invitationId } });
    await change(server, leader, {
        requestId: `matchmaking-opponents-${leader.username}`,
        request: { action: 'start-party', partyId: ref.partyId, rosterRevision: 1, searchId: crypto.randomUUID(), opponents: true }
    });
}

async function change(server: PGliteTracedRallarServer, session: AuthSession, input: ChangeInput) {
    const response = await server.app.request(`${base}/requests/${input.requestId}`, {
        method: 'POST',
        headers: headers(session),
        body: JSON.stringify(input.request)
    });
    assert.equal(response.status, 200);
    const result = decodeMatchmakingMutationResult(await response.json());
    assert.equal(result.status, 'applied');
    return result;
}

async function read(server: PGliteTracedRallarServer, session: AuthSession) {
    const response = await server.app.request(base, { headers: headers(session) });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    return decodeMatchmakingSnapshot(await response.json());
}

function headers(session: AuthSession): Record<string, string> {
    return { authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId, 'content-type': 'application/json' };
}
