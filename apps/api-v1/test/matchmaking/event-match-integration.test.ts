import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { toEventCourtGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { decodeEventMatchSnapshot, type EventMatchRequest } from '@shared/api/matchmaking/event-match.ts';
import { decodeMatchmakingMutationResult } from '@shared/api/matchmaking/matchmaking-request.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { decodeEventInvitationResult, type EventInvitationRequest } from '@shared/api/room-events/event-invitation.ts';
import { hashRoomInvitationSecret, isRoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { isTemporaryRoomAdmission, type TemporaryRoomAdmission } from '@shared/api/room-guests/temporary-room.ts';

import { createPGliteTracedRallarServer, issueTracedTestSession, type PGliteTracedRallarServer } from '../db/pglite-traced-rallar-test-runtime.ts';

const scope = { applicationId: 'game', workspaceId: 'default' };
const base = '/api/matchmaking/apps/game/workspaces/default';
const state = '/api/state/apps/game/workspaces/default';
const activity = 'rotation';
const eventFormats = [{ activity, capacity: 6, courtCapacities: [2, 2] }];
const policiesByApplication = { game: { players: 2, searchTimeoutMs: 120000, confirmationTimeoutMs: 30000, maxSearching: 16, eventFormats } };

interface Credential {
    readonly clientId: string;
    readonly accessToken: string;
}

interface Change {
    readonly body: EventMatchRequest;
    readonly requestId?: string;
}

const group = {
    // These isolated servers still share the process-wide creation quota for this application.
    temporaryRoomPoliciesByApplication: { game: { creationLimit: 32 } },
    eventInvitationScopes: [scope],
    guestEventPoliciesByApplication: { game: { workspaceId: 'default', maximumCourts: 2, maximumCapacity: 6, defaultCapacity: 6, creationLimit: 32 } }
};

test('only the manager can find an opponent, recover its size and cancel without revealing the other gathering', async () => {
    const server = await createPGliteTracedRallarServer({
        group,
        stateApi: { strictReadAuthorization: true },
        matchmaking: { policiesByApplication }
    });
    try {
        const first = await createGathering(server);
        const second = await createGathering(server);
        const initial = await read(server, first);
        assert.equal(initial.status, 'idle');
        const guest = await join(server, first);
        await join(server, first);
        await join(server, second);
        const account = await issueTracedTestSession(server.rallar.runtime, 'alice');
        const path = gatheringPath(first);
        const court = await toEventCourtGuestCredential(first.room, first.access.clientId, secret());
        for (const actor of [guest, account, second.access, court]) {
            assert.equal((await server.app.request(path, { headers: headers(actor) })).status, 403);
        }
        const foreign = path.replace('/default/', '/foreign/');
        assert.equal((await server.app.request(foreign, { headers: headers(first.access) })).status, 403);
        assert.equal((await server.app.request(base, { headers: headers(first.access) })).status, 401);

        const start: EventMatchRequest = { action: 'start-event', searchId: 'earlier', activity, rosterRevision: initial.rosterRevision };
        const command = async (body: object, access: Credential = first.access) =>
            server.app.request(toApiMutationRequestPath(path, crypto.randomUUID()), { method: 'POST', headers: headers(access), body: JSON.stringify(body) });
        assert.equal((await command({ action: 'confirm', searchId: 'earlier' })).status, 400);
        assert.equal((await command({ ...start, capacity: 6 })).status, 400);
        assert.equal((await command(start, second.access)).status, 403);
        assert.equal((await command(start, account)).status, 403);
        assert.equal((await command(start, court)).status, 403);
        const accountRequest = await server.app.request(toApiMutationRequestPath(base, crypto.randomUUID()), {
            method: 'POST',
            headers: headers(account),
            body: JSON.stringify(start)
        });
        assert.equal(accountRequest.status, 400);
        assert.equal((await change(server, first, { body: start })).status, 'refused');
        const firstStart = { ...start, searchId: 'first', rosterRevision: (await read(server, first)).rosterRevision };
        assert.equal((await change(server, { ...first, access: guest }, { body: firstStart })).status, 'refused');
        const requestId = crypto.randomUUID();
        const result = await change(server, first, { body: firstStart, requestId });
        assert.equal(result.status, 'applied');
        assert.deepEqual(await change(server, first, { body: firstStart, requestId }), result);
        assert.equal((await read(server, first)).status, 'searching');
        const secondStart = { ...start, searchId: 'second', rosterRevision: (await read(server, second)).rosterRevision };
        assert.equal((await change(server, second, { body: secondStart })).status, 'applied');
        const proposed = await read(server, first);
        assert.ok(proposed.expiresAtEpochMs !== null && proposed.expiresAtEpochMs > proposed.observedAtEpochMs);
        assert.deepEqual(proposed, {
            source: first.room,
            size: 3,
            opponentSize: 2,
            host: true,
            status: 'proposed',
            activity,
            searchId: 'first',
            rosterRevision: firstStart.rosterRevision,
            observedAtEpochMs: proposed.observedAtEpochMs,
            expiresAtEpochMs: proposed.expiresAtEpochMs
        });
        const peer = await read(server, second);
        assert.equal(peer.host, false);
        assert.equal(peer.opponentSize, 3);
        assert.equal(peer.expiresAtEpochMs, proposed.expiresAtEpochMs);
        assert.equal((await change(server, second, { body: { action: 'cancel', searchId: 'second' } })).status, 'applied');
        assert.equal((await read(server, first)).status, 'idle');
        assert.equal((await read(server, second)).status, 'idle');
        await change(server, first, { body: { ...firstStart, searchId: 'retry-a' } });
        await change(server, second, { body: { ...secondStart, searchId: 'retry-b' } });
        assert.equal((await read(server, first)).status, 'proposed');
        await join(server, second);
        assert.equal((await read(server, first)).status, 'idle');
        assert.equal((await read(server, second)).status, 'idle');
        await change(server, first, { body: { ...firstStart, searchId: 'fresh' } });
        assert.equal((await read(server, first)).status, 'searching');
    }
    finally {
        await server.stop();
    }
}, 15000);

for (const staleRecipient of [false, true]) {
    test(staleRecipient ? 'a changed recipient invalidates hosting' : 'the proposed host alone can create and recover one event', async () => {
        const server = await createPGliteTracedRallarServer({
            group,
            stateApi: { strictReadAuthorization: true },
            matchmaking: { policiesByApplication }
        });
        try {
            const host = await createGathering(server);
            const peer = await createGathering(server);
            const member = await join(server, host);
            for (const party of [host, peer]) {
                const rosterRevision = (await read(server, party)).rosterRevision;
                const body: EventMatchRequest = { action: 'start-event', activity, searchId: party === host ? 'first' : 'second', rosterRevision };
                assert.equal((await change(server, party, { body })).status, 'applied');
            }
            const proposal = await read(server, host);
            assert.ok(proposal.host && proposal.expiresAtEpochMs);
            const match = { source: host.room, searchId: 'first', expiresAtEpochMs: proposal.expiresAtEpochMs };
            const body = { courtCapacities: [2, 2], match, invitationVerifier: await hashRoomInvitationSecret(secret()), guestSecret: secret() };
            const create = (actor: Credential | null, fields: object = {}, id = crypto.randomUUID()) =>
                server.app.request(toApiMutationRequestPath(state + '/guest-events', id), {
                    method: 'POST',
                    headers: actor ? headers(actor) : { 'content-type': 'application/json' },
                    body: JSON.stringify({ ...body, ...fields })
                });
            if (staleRecipient) {
                await join(server, peer);
                assert.equal((await create(host.access)).status, 403);
                assert.equal((await read(server, host)).status, 'idle');
                return;
            }
            const account = await issueTracedTestSession(server.rallar.runtime, 'alice');
            for (const actor of [null, account, peer.access, member]) {
                assert.equal((await create(actor)).status, 403);
            }
            assert.equal((await create(host.access, { match: { ...match, principalId: host.access.clientId } })).status, 400);
            assert.equal((await create(host.access, { match: { ...match, sessionId: host.access.sessionId } })).status, 400);
            assert.equal((await create(host.access, { match: { ...match, expiresAtEpochMs: match.expiresAtEpochMs + 1 } })).status, 403);
            assert.equal((await create(peer.access, { match: { ...match, source: peer.room, searchId: 'second' } })).status, 403);
            assert.equal((await create(host.access, { courtCapacities: [2] })).status, 403);
            assert.equal((await read(server, host)).status, 'proposed');
            const id = crypto.randomUUID();
            const created = await create(host.access, {}, id);
            assert.equal(created.status, 200);
            const admission = await created.json();
            assert.ok(isTemporaryRoomAdmission(admission));
            assert.equal((await create(null, { match: undefined }, id)).status, 409);
            const replay = await create(host.access, {}, id);
            assert.equal(replay.status, 200);
            assert.deepEqual(await replay.json(), admission);
            assert.equal((await create(host.access)).status, 403);
            assert.equal((await read(server, host)).status, 'idle');
            assert.equal((await read(server, peer)).status, 'idle');
        }
        finally {
            await server.stop();
        }
    }, 15000);
}

for (const phase of ['searching', 'proposed'] as const) {
    test('revoking a private invitation leaves a ' + phase + ' match withdrawn until fresh consent', async () => {
        const server = await createPGliteTracedRallarServer({
            group,
            stateApi: { strictReadAuthorization: true },
            matchmaking: { policiesByApplication }
        });
        try {
            const first = await createGathering(server);
            const second = await createGathering(server);
            const start: EventMatchRequest = { action: 'start-event', activity, searchId: 'first', rosterRevision: (await read(server, first)).rosterRevision };
            assert.equal((await change(server, first, { body: start })).status, 'applied');
            const peer = { ...start, searchId: 'second', rosterRevision: (await read(server, second)).rosterRevision };
            if (phase === 'proposed') {
                assert.equal((await change(server, second, { body: peer })).status, 'applied');
            }
            assert.equal((await read(server, first)).status, phase);

            const lobby = await createGathering(server, 'guest-events');
            const sender = phase === 'proposed' ? await createGathering(server) : first;
            const pairingSecret = secret();
            const opened = await invite(server, sender, {
                action: 'open',
                pairingSecret,
                lobby: lobby.room,
                organizerToken: lobby.access.accessToken
            });
            assert.equal(opened.status, 'pairing');
            if (phase === 'proposed') {
                assert.equal((await read(server, first)).status, 'proposed');
                assert.equal((await invite(server, first, { action: 'offer', pairingSecret })).status, 'offered');
            }
            assert.equal((await read(server, first)).status, 'idle');
            assert.equal((await read(server, second)).status, 'idle');
            const revoked = await invite(server, sender, { action: 'revoke', invitationId: opened.invitationId });
            assert.equal(revoked.status, 'revoked');
            assert.equal((await read(server, first)).status, 'idle');
            assert.equal((await read(server, second)).status, 'idle');
            assert.equal((await change(server, second, { body: { ...peer, searchId: 'retry-b' } })).status, 'applied');
            assert.equal((await read(server, second)).status, 'searching');
            const fresh = { ...start, searchId: 'retry-a', rosterRevision: (await read(server, first)).rosterRevision };
            assert.equal((await change(server, first, { body: fresh })).status, 'applied');
            assert.equal((await read(server, first)).status, 'proposed');
        }
        finally {
            await server.stop();
        }
    }, 15000);
}

test('exhausting the configured mutation quota preserves both private recovery and other managers’ searches', async () => {
    const server = await createPGliteTracedRallarServer({
        group,
        stateApi: { strictReadAuthorization: true, rateLimits: { windowMs: 60000, request: 3 } },
        matchmaking: { policiesByApplication, rateLimit: { requests: 1, windowMs: 60000 } }
    });
    try {
        const first = await createGathering(server);
        const second = await createGathering(server);
        const start: EventMatchRequest = { action: 'start-event', activity, searchId: 'first', rosterRevision: (await read(server, first)).rosterRevision };
        assert.equal((await change(server, first, { body: start })).status, 'applied');
        const limited = await server.app.request(toApiMutationRequestPath(gatheringPath(first), crypto.randomUUID()), {
            method: 'POST',
            headers: headers(first.access),
            body: JSON.stringify({ action: 'cancel', searchId: 'first' })
        });
        assert.equal(limited.status, 429);
        assert.equal((await read(server, first)).status, 'searching');
        const other = { ...start, searchId: 'second', rosterRevision: (await read(server, second)).rosterRevision };
        assert.equal((await change(server, second, { body: other })).status, 'applied');
        assert.equal((await read(server, first)).status, 'proposed');
        const blocked = await server.app.request(gatheringPath(first), { headers: headers(first.access) });
        assert.equal(blocked.status, 429);
        assert.equal((await read(server, second)).status, 'proposed');
    }
    finally {
        await server.stop();
    }
}, 15000);

function headers(access: Credential) {
    return { 'content-type': 'application/json', 'x-client-id': access.clientId, authorization: 'Bearer ' + access.accessToken };
}

function gatheringPath({ room }: TemporaryRoomAdmission) {
    return base + '/gatherings/' + room.groupId;
}

function secret() {
    return randomBytes(32).toString('hex');
}

async function invite({ app }: PGliteTracedRallarServer, party: TemporaryRoomAdmission, request: EventInvitationRequest) {
    const response = await app.request(toApiMutationRequestPath(state + '/event-invitations', crypto.randomUUID()), {
        method: 'POST',
        headers: headers(party.access),
        body: JSON.stringify({ source: party.room, request })
    });
    assert.equal(response.status, 200);
    return decodeEventInvitationResult(await response.json());
}

async function createGathering({ app }: PGliteTracedRallarServer, kind: 'temporary-rooms' | 'guest-events' = 'temporary-rooms') {
    const invitationSecret = secret();
    const response = await app.request(toApiMutationRequestPath(state + '/' + kind, crypto.randomUUID()), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            guestSecret: secret(),
            invitationVerifier: await hashRoomInvitationSecret(invitationSecret),
            displayName: 'House',
            ...(kind === 'guest-events' && { courtCapacities: [2, 2] })
        })
    });
    assert.equal(response.status, 200);
    const admission = await response.json();
    assert.ok(isTemporaryRoomAdmission(admission));
    return { ...admission, invitationSecret };
}

async function join({ app }: PGliteTracedRallarServer, { room, invitationSecret }: Awaited<ReturnType<typeof createGathering>>) {
    const url = state + '/groups/' + room.groupId + '/guests';
    const response = await app.request(toApiMutationRequestPath(url, crypto.randomUUID()), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ invitationSecret, guestSecret: secret(), displayName: 'Guest' })
    });
    assert.equal(response.status, 200);
    const access = await response.json();
    assert.ok(isRoomGuestAccess(access));
    return access;
}

async function read({ app }: PGliteTracedRallarServer, party: TemporaryRoomAdmission) {
    const response = await app.request(gatheringPath(party), { headers: headers(party.access) });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    return decodeEventMatchSnapshot(await response.json());
}

async function change({ app }: PGliteTracedRallarServer, party: TemporaryRoomAdmission, { body, requestId = crypto.randomUUID() }: Change) {
    const response = await app.request(toApiMutationRequestPath(gatheringPath(party), requestId), {
        method: 'POST',
        headers: headers(party.access),
        body: JSON.stringify(body)
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    return decodeMatchmakingMutationResult(await response.json());
}
