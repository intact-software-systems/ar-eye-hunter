import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { computeSha256CanonicalJson } from '@shared-server/rallar-system/protocol/compute-sha256-canonical-json.ts';
import type { InvitationActor, InvitationSubmission } from '@shared-server/rallar-system/room-events/invitations/invitation-command.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';
import { Either } from '@shared/resilience/Either.ts';

import { registerEventInvitationRoutes } from '../../src/room-events/register-event-invitation-routes.ts';
import {
    createGroupStateRouteAuthSession,
    createGroupStateRouteSnapshotWithMember,
    createGroupStateRouteTestDependencies,
    TEST_GROUP_SCOPE
} from '../group-state/group-state-route-test-runtime.ts';
import { createTracedApiTestApp } from '../services/create-traced-api-test-app.ts';

const path = '/api/state/apps/app-1/workspaces/workspace-1/event-invitations';
const room = { ...TEST_GROUP_SCOPE, groupId: 'house' };
const lobby = { ...TEST_GROUP_SCOPE, groupId: 'event' };
const party = { ...TEST_GROUP_SCOPE, partyId: 'party' };
const guestSecret = 'a'.repeat(64);
const pairingSecret = 'b'.repeat(64);
const invitationId = 'd'.repeat(64);

async function invitationApi(enabled = true) {
    const app = createTracedApiTestApp();
    const queued: InvitationSubmission[] = [];
    const viewed: InvitationActor[] = [];
    const guest = await toRoomGuestCredential(room, 'c'.repeat(64));
    const destination = await toRoomGuestCredential(lobby, guestSecret);
    const snapshot = createGroupStateRouteSnapshotWithMember(lobby.groupId, destination.clientId, 'active');
    const account = createGroupStateRouteAuthSession(crypto.randomUUID());
    registerEventInvitationRoutes(app, {
        scopes: enabled ? [TEST_GROUP_SCOPE] : [],
        requireSession: async () => account,
        access: createGroupStateRouteTestDependencies({
            isTemporaryGroupAvailable: async () => true,
            nowEpochMs: () => 5,
            groupService: {
                readCurrentSnapshot: async () => ({
                    ...snapshot,
                    members: [{ ...snapshot.members[0]!, guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: 1000 } }]
                })
            }
        }),
        service: {
            view: async (actor) => {
                viewed.push(actor);
                return null;
            },
            submit: async (command) => {
                queued.push(command);
                return Either.ofRight({ invitationId: command.request.invitationId, status: command.request.action === 'claim' ? 'admitted' : 'pending' });
            }
        }
    });
    const send = (body: object, bearer = guest, suffix = '/requests/' + crypto.randomUUID()) =>
        app.request(path + suffix, {
            method: 'POST',
            body: JSON.stringify(body),
            headers: { authorization: 'Bearer ' + bearer.accessToken, 'x-client-id': bearer.clientId, 'content-type': 'application/json' }
        });
    return { queued, viewed, send, guest, destination, account };
}

test('guest pairing and claims keep raw credentials out of durable commands', async () => {
    const { queued, send, guest, destination } = await invitationApi();
    const open = { action: 'open', pairingSecret, organizerToken: destination.accessToken, lobby };
    const opened = await send({ source: room, request: open });
    assert.equal(opened.status, 200);
    assert.match(opened.headers.get('cache-control') ?? '', /no-store/);
    assert.deepEqual(queued[0]?.request, {
        action: 'open',
        invitationId: await hashRoomInvitationSecret(pairingSecret),
        lobby,
        organizerSessionId: destination.sessionId
    });
    const request = { action: 'claim', lobby, guestSecret, displayName: 'Ada', invitationId };
    const response = await send({ source: room, request });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).access.clientId, destination.clientId);
    assert.equal(queued[1]?.principalId, guest.clientId);
    assert.deepEqual(queued[1]?.request, {
        action: 'claim',
        lobby,
        invitationId,
        guest: {
            principalId: destination.clientId,
            sessionId: destination.sessionId,
            displayName: 'Ada',
            accessTokenDigest: await hashAuthSecret(destination.accessToken)
        }
    });
    for (const secret of [guest.accessToken, destination.accessToken, pairingSecret, guestSecret]) {
        assert.equal(JSON.stringify(queued).includes(secret), false);
    }
});

test('account invites bind the signed-in principal and account claims return no guest grant', async () => {
    const { queued, send, account, viewed } = await invitationApi();
    const requestId = crypto.randomUUID();
    const request = { action: 'invite', lobby, recipientId: 'friend' };
    assert.equal((await send({ source: party, request }, account, '/requests/' + requestId)).status, 200);
    assert.equal(queued[0]?.request.invitationId, computeSha256CanonicalJson({ source: party, principalId: account.clientId, requestId }));
    const claimed = await send({ source: party, request: { action: 'claim', invitationId, lobby, guestSecret: null, displayName: null } }, account);
    assert.deepEqual(await claimed.json(), { status: 'admitted', invitationId });
    const view = await send({ source: party }, account, '/view');
    assert.equal(await view.json(), null);
    assert.match(view.headers.get('cache-control') ?? '', /no-store/);
    assert.deepEqual(viewed, [{ source: party, principalId: account.clientId, sessionId: account.sessionId }]);
});

test('mixed audiences, malformed secrets, foreign destinations and forged actors cannot reach the invitation service', async () => {
    const { queued, send, guest, account, viewed } = await invitationApi();
    const accept = { action: 'accept', invitationId };
    for (
        const request of [
            { ...accept, principalId: 'someone' },
            { action: 'invite', lobby, recipientId: 'friend' },
            { action: 'open', lobby, pairingSecret, organizerToken: guest.accessToken },
            { action: 'offer', pairingSecret: 'invalid' },
            { action: 'claim', lobby, invitationId, guestSecret: null, displayName: null },
            { action: 'claim', lobby: { ...lobby, workspaceId: 'other' }, invitationId, guestSecret, displayName: 'Ada' }
        ]
    ) {
        assert.ok([400, 403].includes((await send({ source: room, request })).status));
    }
    assert.equal((await send({ source: party, request: accept })).status, 403);
    assert.equal((await send({ source: room, request: accept }, account)).status, 403);
    assert.equal((await send({ source: lobby, request: accept })).status, 403);
    assert.equal((await send({ source: { ...party, workspaceId: 'other' } }, account, '/view')).status, 400);
    assert.deepEqual([queued, viewed], [[], []]);
});

test('a disabled workspace refuses reads and writes before reaching the service', async () => {
    const { queued, viewed, send, account } = await invitationApi(false);
    assert.equal((await send({ source: party }, account, '/view')).status, 403);
    assert.equal((await send({ source: room, request: { action: 'offer', pairingSecret } })).status, 403);
    assert.deepEqual([queued, viewed], [[], []]);
});

test('one actor exhausting the command budget can still read and cannot block another actor', async () => {
    const { queued, send, account } = await invitationApi();
    const command = { source: party, request: { action: 'accept', invitationId } };
    for (let attempt = 0; attempt < 30; attempt++) {
        assert.equal((await send(command, account)).status, 200);
    }
    assert.equal((await send(command, account)).status, 429);
    assert.equal(queued.length, 30);
    assert.equal((await send({ source: party }, account, '/view')).status, 200);
    assert.equal((await send({ source: room, request: command.request })).status, 200);
});
