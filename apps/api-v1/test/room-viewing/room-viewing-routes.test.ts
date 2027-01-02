import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import type { RoomViewingCommand } from '@shared-server/rallar-system/room-viewing/room-viewing-command.ts';
import type { RoomPlayerSession } from '@shared/api/group-presence/present-room-players.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import { registerRoomViewingRoutes } from '../../src/room-viewing/register-room-viewing-routes.ts';
import { authenticationRequired } from '../../src/services/request-auth-service.ts';
import { createGroupStateRouteSnapshotWithMember, TEST_GROUP_SCOPE } from '../group-state/group-state-route-test-runtime.ts';
import { createTracedApiTestApp } from '../services/create-traced-api-test-app.ts';

const roomRef = { ...TEST_GROUP_SCOPE, groupId: 'room-1' };
const path = `/api/state/apps/${roomRef.applicationId}/workspaces/${roomRef.workspaceId}/groups/room-1/viewing`;
const changePath = `${path}/requests/room-viewing-request-1`;
const agreement = { action: 'agree', subjectId: 'match-1', replaces: null, choiceToken: 'token' };
const view = { subjectId: 'match-1', agreed: true, agreedCount: 1, playerCount: 1, open: true, viewingId: 'viewing-1', choiceToken: 'token' };
const asAda = { 'x-client-id': 'ada' };

function createRoutes(snapshot: GroupSnapshot = createGroupStateRouteSnapshotWithMember('room-1', 'ada', 'active')) {
    const app = createTracedApiTestApp();
    const commands: RoomViewingCommand[] = [];
    const readers: RoomPlayerSession[] = [];
    registerRoomViewingRoutes(app, {
        viewing: {
            change: {
                submit: async ({ command }) => {
                    commands.push(command);
                    return Either.ofRight({ status: 'agreed' as const });
                }
            },
            readMemberViewing: async (member) => {
                readers.push(member);
                return member.principalId === 'mallory' ? null : view;
            }
        },
        readRoom: async (ref) => ref.groupId === roomRef.groupId ? snapshot : undefined,
        requireSession: async (request) => {
            const clientId = request.header('x-client-id');
            if (!clientId) {
                throw authenticationRequired('Unauthorized');
            }
            return { clientId, username: clientId, sessionId: `${clientId}-session`, accessToken: 'token', issuedAtEpochMs: 1, expiresAtEpochMs: 1_000 };
        },
        nowEpochMs: () => 100
    });
    const send = (body: string, headers: Record<string, string> = asAda, target = changePath) => app.request(target, { method: 'POST', headers, body });
    const read = (headers: Record<string, string> = asAda) => app.request(path, { headers });
    return { commands, readers, send, read };
}

test('a change reaches the service under the caller\'s own identity, and the caller names no id', async () => {
    const routes = createRoutes();
    const response = await routes.send(JSON.stringify(agreement));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'agreed' });
    assert.deepEqual(routes.commands, [{
        roomRef,
        principalId: 'ada',
        sessionId: 'ada-session',
        requestId: 'room-viewing-request-1',
        change: agreement,
        newViewingId: null
    }]);
    for (
        const body of [
            '{',
            '{}',
            '{"action":"open"}',
            '{"action":"agree"}',
            '{"action":"agree","subjectId":"match-1","replaces":null}',
            '{"action":"withdraw","viewingId":"mine"}',
            '{"action":"withdraw","principalId":"ben"}'
        ]
    ) {
        assert.equal((await routes.send(body)).status, 400);
    }
    assert.equal((await routes.send(JSON.stringify(agreement), asAda, `${path}/requests/short`)).status, 400);
    assert.equal(routes.commands.length, 1);
});

test('the viewing is read for the caller\'s own session, and refused to a stranger and to nobody', async () => {
    const routes = createRoutes();
    const response = await routes.read();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await response.json(), view);
    assert.deepEqual(routes.readers, [{ roomRef, principalId: 'ada', sessionId: 'ada-session' }]);
    assert.equal((await routes.read({ 'x-client-id': 'mallory' })).status, 403);
    assert.equal((await routes.read({})).status, 401);
});

test('a guest reads and changes only the viewing of its own room', async () => {
    const guest = await toRoomGuestCredential(roomRef, '05'.repeat(32));
    const headers = { authorization: `Bearer ${guest.accessToken}`, 'x-client-id': guest.clientId, 'x-session-id': guest.sessionId };
    const snapshot = createGroupStateRouteSnapshotWithMember('room-1', guest.clientId, 'active');
    const routes = createRoutes({
        ...snapshot,
        members: snapshot.members.map((member) => ({ ...member, guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: 1_000 } }))
    });
    assert.equal((await routes.read(headers)).status, 200);
    assert.equal((await routes.send('{"action":"withdraw"}', headers)).status, 200);
    assert.equal(routes.commands[0]?.principalId, guest.clientId);
    const other = await routes.send(JSON.stringify(agreement), headers, changePath.replace('room-1', 'room-2'));
    assert.ok([401, 403].includes(other.status));
    assert.equal(routes.commands.length, 1);
});
