import assert from 'node:assert/strict';

import type { AuthSession } from '@shared/api/api-config.ts';
import { validateAuthoritativeGroupSnapshot } from '@shared/api/authoritative-state-validation.ts';
import {
    requireEpoch,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { FriendsRequest } from '@shared/api/friends/friends-request.ts';
import {
    decodeMatchmakingMutationResult,
    type MatchmakingRequest
} from '@shared/api/matchmaking/matchmaking-request.ts';
import { decodeMatchmakingSnapshot, type MatchmakingState } from '@shared/api/matchmaking/matchmaking-snapshot.ts';
import type { PartyRequest } from '@shared/api/parties/party-request.ts';
import type {
    ConnectClientSessionRequest,
    UpsertClientInstanceRequest,
    UpsertClientPrincipalRequest
} from '@shared/api/state-types.ts';

interface MatchmakingApi {
    request(path: string, options: RequestInit): Response | Promise<Response>;
}

export const opposingPartyPolicy = {
    players: 2,
    opposingPartySizes: [2],
    searchTimeoutMs: 120000,
    confirmationTimeoutMs: 30000,
    maxSearching: 16
};

interface ChangeInput {
    readonly requestId: string;
    readonly request: MatchmakingRequest;
}

const base = '/api/matchmaking/apps/game/workspaces/default';

export async function proveAccountMatchmaking(
    api: MatchmakingApi,
    alice: AuthSession,
    admin: AuthSession
): Promise<void> {
    const first = await change(api, alice, {
        requestId: 'matchmaking-start-alice',
        request: { action: 'start', searchId: 'search-alice' }
    });
    assert.deepEqual(
        await change(api, alice, {
            requestId: 'matchmaking-start-alice',
            request: { action: 'start', searchId: 'search-alice' }
        }),
        first
    );
    assert.equal((await read(api, alice)).state.status, 'searching');
    await change(api, admin, {
        requestId: 'matchmaking-start-admin',
        request: { action: 'start', searchId: 'search-admin' }
    });
    assert.equal((await read(api, alice)).state.status, 'confirming');
    await change(api, alice, {
        requestId: 'matchmaking-confirm-alice',
        request: { action: 'confirm', searchId: 'search-alice' }
    });
    assert.equal((await read(api, admin)).state.status, 'confirming');
    await change(api, admin, {
        requestId: 'matchmaking-confirm-admin',
        request: { action: 'confirm', searchId: 'search-admin' }
    });
    const matched = (await read(api, alice)).state;
    assert.equal(matched.status, 'matched');
    assert.deepEqual((await read(api, admin)).state, { ...matched, searchId: 'search-admin' });
    const response = await api.request(`/api/state/apps/game/workspaces/default/groups/${matched.roomRef.groupId}`, {
        headers: headers(alice)
    });
    assert.equal(response.status, 200);
    const room = requireRecord(await response.json(), 'Room response');
    validateAuthoritativeGroupSnapshot(room);
    assert.deepEqual(room.members.map((member) => member.principalId).sort(), ['admin', 'alice']);
    assert.equal(room.group.maxMembers, 2);
    const other = await api.request('/api/matchmaking/apps/other/workspaces/default', { headers: headers(alice) });
    assert.equal(decodeMatchmakingSnapshot(await other.json()).state.status, 'idle');
}

export async function proveOpposingParties(api: MatchmakingApi): Promise<void> {
    const outsider = await registerPlayer(api, 'outside');
    const first = await registerPlayer(api, 'first');
    const second = await registerPlayer(api, 'second');
    const third = await registerPlayer(api, 'third');
    const fourth = await registerPlayer(api, 'fourth');
    await searchAsParty(api, first, second);
    assert.equal((await read(api, second)).state.status, 'searching');
    await searchAsParty(api, third, fourth);
    assert.equal((await read(api, outsider)).state.status, 'idle');

    const sessions = [first, second, third, fourth];
    const proposal = (await read(api, first)).state;
    assert.equal(proposal.status, 'confirming');
    const sides = new Map(proposal.players.map((player) => [player.principalId, player.matchSide]));
    assert.deepEqual(new Set(sides.keys()), new Set(sessions.map((session) => session.clientId)));
    assert.deepEqual(new Set(sides.values()), new Set(['a', 'b']));
    assert.equal(sides.get(first.clientId), sides.get(second.clientId));
    assert.equal(sides.get(third.clientId), sides.get(fourth.clientId));
    for (const session of sessions) {
        const current: MatchmakingState = session === first ? proposal : (await read(api, session)).state;
        assert.equal(current.status, 'confirming');
        assert.deepEqual(new Map(current.players.map((player) => [player.principalId, player.matchSide])), sides);
        await change(api, session, {
            requestId: `matchmaking-confirm-${session.username}`,
            request: { action: 'confirm', searchId: current.searchId }
        });
    }
    const matched = (await read(api, first)).state;
    assert.equal(matched.status, 'matched');
    const path = `/api/state/apps/game/workspaces/default/groups/${matched.roomRef.groupId}`;
    const denied = await api.request(path, { headers: headers(outsider) });
    assert.equal(denied.status, 403);
    assert.equal((await denied.text()).includes('matchSide'), false);
    for (const session of sessions) {
        const response = await api.request(path, { headers: headers(session) });
        assert.equal(response.status, 200);
        const body = await response.text();
        assert.equal(body.includes('private-party-'), false);
        assert.equal(sessions.some((player) => body.includes(player.accessToken)), false);
        const room = requireRecord(JSON.parse(body), 'Matched room');
        validateAuthoritativeGroupSnapshot(room);
        assert.deepEqual(new Map(room.members.map((member) => [member.principalId, member.matchSide])), sides);
    }

    const owner = sessions.find((session) => session.clientId === matched.leaderPrincipalId);
    assert.ok(owner);
    await proveVacatedSeat(api, { path, outsider, owner, second, sides });
    await proveDisconnectedParty(api, sessions);
}

interface VacatedSeat {
    readonly path: string;
    readonly outsider: AuthSession;
    readonly owner: AuthSession;
    readonly second: AuthSession;
    readonly sides: ReadonlyMap<string, string | undefined>;
}

async function proveVacatedSeat(
    api: MatchmakingApi,
    { path, outsider, owner, second, sides }: VacatedSeat
): Promise<void> {
    const leave = (session: AuthSession) =>
        api.request(`${path}/members/${session.clientId}/requests/${crypto.randomUUID()}`, {
            method: 'PUT',
            headers: headers(session),
            body: JSON.stringify({ status: 'left' })
        });
    const outside = await leave(outsider);
    assert.equal(outside.status, 403);
    assert.equal((await outside.text()).includes('matchSide'), false);
    const departure = await leave(second);
    assert.equal(departure.status, 200);
    const join = (session: AuthSession) =>
        api.request(`${path}/join/requests/${crypto.randomUUID()}`, {
            method: 'POST',
            headers: headers(session),
            body: JSON.stringify({ participation: 'player' })
        });
    const replacement = await join(outsider);
    assert.equal(replacement.status, 403);
    assert.equal((await replacement.text()).includes('matchSide'), false);
    await proveListedMatchSkipped(api, { path, owner, outsider });
    const returning = await join(second);
    assert.equal(returning.status, 200);
    const restored = requireRecord(await returning.json(), 'Restored match');
    validateAuthoritativeGroupSnapshot(restored);
    assert.deepEqual(new Map(restored.members.map((member) => [member.principalId, member.matchSide])), sides);
}

async function proveListedMatchSkipped(
    api: MatchmakingApi,
    { path, owner, outsider }: Pick<VacatedSeat, 'path' | 'owner' | 'outsider'>
): Promise<void> {
    const listed = await api.request(`${path}/requests/${crypto.randomUUID()}`, {
        method: 'PUT',
        headers: headers(owner),
        body: JSON.stringify({ directoryListing: 'listed' })
    });
    assert.equal(listed.status, 200);
    // A temporary room is a Quick Join candidate only while a player is present.
    const online = await api.request(`${path}/sessions/${owner.sessionId}/requests/${crypto.randomUUID()}`, {
        method: 'PUT',
        headers: headers(owner),
        body: JSON.stringify({
            principalId: owner.clientId,
            generationId: crypto.randomUUID(),
            connectionGenerationId: 'party-browser',
            publicationKey: null
        })
    });
    assert.equal(online.status, 200);
    const quickJoin = await api.request(
        '/api/state/apps/game/workspaces/default/groups/quick-join/requests/' + crypto.randomUUID(),
        {
            method: 'POST',
            headers: headers(outsider),
            body: JSON.stringify({ includeEmpty: true })
        }
    );
    assert.equal(quickJoin.status, 200);
    assert.deepEqual(await quickJoin.json(), { status: 'unavailable' });
}

async function proveDisconnectedParty(api: MatchmakingApi, sessions: readonly AuthSession[]): Promise<void> {
    const [first, , third] = sessions;
    await startSearch(api, first);
    await startSearch(api, third);
    for (const session of sessions) {
        const { state } = await read(api, session);
        assert.equal(state.status, 'confirming');
        await change(api, session, {
            requestId: crypto.randomUUID(),
            request: { action: 'confirm', searchId: state.searchId }
        });
        if (session === first) {
            const path = '/api/state/apps/game/workspaces/default/clients/' + first.clientId +
                '/instances/browser/sessions/' + first.sessionId;
            const response = await api.request(path + '/disconnect/requests/' + crypto.randomUUID(), {
                method: 'POST',
                headers: headers(first),
                body: JSON.stringify({ generationId: 'party-browser', reason: 'gone' })
            });
            assert.equal(response.status, 200);
            assert.deepEqual(requireRecord(await response.json(), 'Disconnected player').activeSessions, []);
        }
    }
    for (const session of sessions) {
        const { state } = await read(api, session);
        assert.equal(state.status, 'ended');
        assert.equal(state.reason, 'admission-denied');
    }
}

async function registerPlayer(api: MatchmakingApi, label: string): Promise<AuthSession> {
    const username = label + crypto.randomUUID().slice(0, 8);
    const credentials = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password: crypto.randomUUID() })
    };
    const registration = await api.request(`/api/auth/register/requests/matchmaking-register-${username}`, credentials);
    assert.equal(registration.status, 201);
    const login = await api.request(`/api/auth/login/requests/matchmaking-login-${username}`, credentials);
    assert.equal(login.status, 200);
    const { clientId, sessionId, accessToken, expiresAtEpochMs } = requireRecord(await login.json(), 'Login');
    requireString(clientId, 'Account');
    requireString(sessionId, 'Session');
    requireString(accessToken, 'Access token');
    requireEpoch(expiresAtEpochMs, 'Session expiry');
    const session = { username, clientId, sessionId, accessToken, expiresAtEpochMs };
    const client = `/api/state/apps/game/workspaces/default/clients/${clientId}`;
    const instance = `${client}/instances/browser`;
    async function put(
        path: string,
        body: UpsertClientPrincipalRequest | UpsertClientInstanceRequest | ConnectClientSessionRequest
    ) {
        const response = await api.request(`${path}/requests/${crypto.randomUUID()}`, {
            method: 'PUT',
            headers: headers(session),
            body: JSON.stringify(body)
        });
        assert.equal(response.status, 200);
    }
    await put(`${client}/principal`, { username, status: 'active' });
    await put(instance, { status: 'active', platform: 'server' });
    await put(`${instance}/sessions/${sessionId}`, {
        generationId: 'party-browser',
        presenceState: 'online',
        transport: 'http'
    });
    return session;
}

async function searchAsParty(api: MatchmakingApi, leader: AuthSession, partner: AuthSession) {
    const ref = partyRef(leader);
    const invitationId = crypto.randomUUID();
    async function apply(session: AuthSession, request: FriendsRequest | PartyRequest) {
        const path = 'intent' in request ? '/api/parties/apps/game/workspaces/default' : '/api/friends';
        const response = await api.request(`${path}/requests/${crypto.randomUUID()}`, {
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
    await apply(leader, {
        ref,
        expectedRosterRevision: 0,
        intent: { action: 'invite', principalId: partner.clientId, invitationId }
    });
    await apply(partner, { ref, expectedRosterRevision: null, intent: { action: 'accept', invitationId } });
    await startSearch(api, leader);
}

function partyRef(leader: AuthSession) {
    return { applicationId: 'game', workspaceId: 'default', partyId: `private-party-${leader.username}` };
}

async function startSearch(api: MatchmakingApi, leader: AuthSession): Promise<void> {
    await change(api, leader, {
        requestId: crypto.randomUUID(),
        request: {
            action: 'start-party',
            partyId: partyRef(leader).partyId,
            rosterRevision: 1,
            searchId: crypto.randomUUID(),
            opponents: true
        }
    });
}

async function change(api: MatchmakingApi, session: AuthSession, input: ChangeInput) {
    const response = await api.request(`${base}/requests/${input.requestId}`, {
        method: 'POST',
        headers: headers(session),
        body: JSON.stringify(input.request)
    });
    assert.equal(response.status, 200);
    const result = decodeMatchmakingMutationResult(await response.json());
    assert.equal(result.status, 'applied');
    return result;
}

async function read(api: MatchmakingApi, session: AuthSession) {
    const response = await api.request(base, { headers: headers(session) });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    return decodeMatchmakingSnapshot(await response.json());
}

function headers(session: AuthSession): Record<string, string> {
    return {
        authorization: `Bearer ${session.accessToken}`,
        'x-client-id': session.clientId,
        'content-type': 'application/json'
    };
}

/** Discovery never grants admission, even when a host lists an active matchmaking party. */
export async function provePartyOffers(api: MatchmakingApi): Promise<void> {
    const host = await registerPlayer(api, 'host');
    const member = await registerPlayer(api, 'member');
    const outsider = await registerPlayer(api, 'viewer');
    const path = '/api/parties/apps/game/workspaces/default';
    for (const method of ['offers', 'offer-settings']) {
        assert.equal((await api.request(path + '/' + method, {})).status, 401);
    }
    await searchAsParty(api, host, member);
    const offers = async () => {
        const response = await api.request(path + '/offers?principalId=' + host.clientId, {
            headers: headers(outsider)
        });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
        return await response.json();
    };
    assert.deepEqual(await offers(), { offers: [] });
    await changeOffer(api, host, 'publish-offer');
    await changeOffer(api, member, 'Otter');
    assert.deepEqual(await offers(), { offers: [{ label: 'Party', availability: 'full', aliases: ['Otter'] }] });
    const privateView = await api.request(path, { headers: headers(outsider) });
    assert.equal(requireRecord(await privateView.json(), 'Party view').party, null);
    assert.deepEqual(await (await api.request(path + '/offer-settings', { headers: headers(outsider) })).json(), {
        settings: null
    });
    await changeOffer(api, member, null);
    assert.deepEqual(await offers(), { offers: [{ label: 'Party', availability: 'full', aliases: [] }] });
    await changeOffer(api, host, 'hide-offer');
    assert.deepEqual(await offers(), { offers: [] });
    assert.equal((await read(api, member)).state.status, 'searching');
}

async function changeOffer(
    api: MatchmakingApi,
    session: AuthSession,
    choice: 'publish-offer' | 'hide-offer' | 'Otter' | null
): Promise<void> {
    const path = '/api/parties/apps/game/workspaces/default';
    const response = await api.request(path + '/offer-settings', { headers: headers(session) });
    assert.equal(response.status, 200);
    const { ref, rosterRevision, expectedPartyRevision } = requireRecord(
        requireRecord(await response.json(), 'Settings').settings,
        'My party settings'
    );
    const intent = choice === 'publish-offer' || choice === 'hide-offer'
        ? { action: choice, expectedPartyRevision }
        : { action: 'set-offer-alias', alias: choice, expectedPartyRevision };
    const changed = await api.request(path + '/requests/' + crypto.randomUUID(), {
        method: 'POST',
        headers: headers(session),
        body: JSON.stringify({ ref, expectedRosterRevision: rosterRevision, intent })
    });
    assert.equal(changed.status, 200);
    assert.equal(requireRecord(await changed.json(), 'Offer result').status, 'applied');
}
