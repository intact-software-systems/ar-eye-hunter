import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import type { RoomMoveListCommand } from '@shared-server/rallar-system/room-move-lists/room-move-list-command.ts';
import type { RoomTurnAlertCommand } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-command.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import { generateVAPIDKeys } from 'web-push';

import { registerRoomMoveListRoutes } from '../../src/room-move-lists/register-room-move-list-routes.ts';
import { authenticationRequired } from '../../src/services/request-auth-service.ts';
import { createGroupStateRouteSnapshotWithMember, TEST_GROUP_SCOPE } from '../group-state/group-state-route-test-runtime.ts';
import { createTracedApiTestApp } from '../services/create-traced-api-test-app.ts';

const roomRef = { ...TEST_GROUP_SCOPE, groupId: 'room-1' };
const path = `/api/state/apps/${roomRef.applicationId}/workspaces/${roomRef.workspaceId}/groups/room-1/move-list`;
const changePath = `${path}/requests/move-list-request-0001`;
const page = { list: null, moves: [] };
const sharePath = `${path}/shares/3`;
const shares = new Map([['ada', { deal: 3, values: ['a', 'c'], passed: null }], ['bo', { deal: 3, values: ['b', 'd'], passed: null }]]);

function createRoutes(snapshot: GroupSnapshot, sendsPush = true) {
    const app = createTracedApiTestApp();
    const commands: RoomMoveListCommand[] = [];
    const turnAlertCommands: RoomTurnAlertCommand[] = [];
    const reads: number[] = [];
    const shareReads: [number, string][] = [];
    registerRoomMoveListRoutes(app, {
        change: {
            submit: async ({ command }) => {
                commands.push(command);
                return Either.ofRight({ status: 'refused' as const, code: 'number-conflict' as const });
            }
        },
        moveLists: {
            readPage: async (_room, fromNumber) => {
                reads.push(fromNumber);
                return page;
            },
            readOwnShare: async (_room, deal, principalId) => {
                shareReads.push([deal, principalId]);
                const share = shares.get(principalId);
                if (share === undefined) {
                    return Either.ofLeft('not-seated');
                }
                return deal === share.deal ? Either.ofRight(share) : Either.ofLeft('deal-unavailable');
            }
        },
        turnAlerts: sendsPush
            ? {
                submit: async ({ command }) => {
                    turnAlertCommands.push(command);
                    return Either.ofRight({ status: 'enabled' as const });
                }
            }
            : null,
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
    const send = (body: string, headers: Record<string, string> = { 'x-client-id': 'ada' }, target = changePath) =>
        app.request(target, { method: 'POST', headers, body });
    const read = (query = '', headers: Record<string, string> = { 'x-client-id': 'ada' }) => app.request(path + query, { headers });
    const readShare = (headers: Record<string, string>, target = sharePath) => app.request(target, { headers });
    return { commands, turnAlertCommands, reads, shareReads, send, read, readShare };
}

const append = { action: 'append', listId: 'list-1', expectedNumber: 2, value: { step: 2 } };
const rolling = { ...append, roll: { dice: 2, sides: 6 } };

test('a change reaches the service under the caller\'s own identity, and a refusal is a typed answer', async () => {
    const routes = createRoutes(createGroupStateRouteSnapshotWithMember('room-1', 'ada', 'active'));
    const response = await routes.send(JSON.stringify(append));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'refused', code: 'number-conflict' });
    assert.equal((await routes.send(JSON.stringify(rolling))).status, 200);
    const command = { roomRef, principalId: 'ada', sessionId: 'ada-session', requestId: 'move-list-request-0001' };
    assert.deepEqual(routes.commands, [{ ...command, change: append }, { ...command, change: rolling }]);
});

test('a malformed change, page or request id is refused before the service', async () => {
    const routes = createRoutes(createGroupStateRouteSnapshotWithMember('room-1', 'ada', 'active'));
    for (
        const body of [
            '{',
            '{}',
            JSON.stringify({ ...append, seat: 1 }),
            JSON.stringify({ ...append, expectedNumber: 0 }),
            JSON.stringify({ ...rolling, rolled: [6, 6] }),
            JSON.stringify({ ...append, take: { deal: 1, count: 1, values: ['a'] } })
        ]
    ) {
        assert.equal((await routes.send(body)).status, 400);
    }
    assert.equal((await routes.send(JSON.stringify(append), { 'x-client-id': 'ada' }, `${path}/requests/short`)).status, 400);
    for (const from of ['0', '-1', '1.5', 'first', '']) {
        assert.equal((await routes.read(`?from=${from}`)).status, 400);
    }
    assert.deepEqual([routes.commands, routes.reads], [[], []]);
});

test('every active member reads the list, a spectator included, and a stranger, a former member and nobody do not', async () => {
    const snapshot = createGroupStateRouteSnapshotWithMember('room-1', 'ada', 'active');
    const spectator = { ...snapshot, members: snapshot.members.map((member) => ({ ...member, role: 'spectator' }) as GroupMember) };
    for (const room of [snapshot, spectator]) {
        const response = await createRoutes(room).read('?from=7');
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
        assert.deepEqual(await response.json(), page);
    }
    const routes = createRoutes(createGroupStateRouteSnapshotWithMember('room-1', 'ada', 'left'));
    assert.equal((await routes.read()).status, 403);
    assert.equal((await routes.read('', { 'x-client-id': 'mallory' })).status, 403);
    assert.equal((await routes.read('', {})).status, 401);
    assert.deepEqual(routes.reads, []);
});

test('a guest reads and changes only the list of its own room', async () => {
    const guest = await toRoomGuestCredential(roomRef, '05'.repeat(32));
    const headers = { authorization: `Bearer ${guest.accessToken}`, 'x-client-id': guest.clientId, 'x-session-id': guest.sessionId };
    const snapshot = createGroupStateRouteSnapshotWithMember('room-1', guest.clientId, 'active');
    const admitted = {
        ...snapshot,
        members: snapshot.members.map((member) => ({ ...member, guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: 1_000 } }))
    };
    const routes = createRoutes(admitted);
    assert.equal((await routes.read('', headers)).status, 200);
    assert.equal((await routes.send(JSON.stringify(append), headers)).status, 200);
    assert.equal(routes.commands[0]?.principalId, guest.clientId);
    assert.equal((await routes.readShare(headers)).status, 403);
    assert.deepEqual(routes.shareReads, [[3, guest.clientId]]);
    assert.ok([401, 403].includes((await routes.readShare(headers, sharePath.replace('room-1', 'room-2'))).status));
    assert.equal(routes.shareReads.length, 1);
    const other = await routes.send(JSON.stringify(append), headers, changePath.replace('room-1', 'room-2'));
    assert.ok([401, 403].includes(other.status));
    assert.equal(routes.commands.length, 1);
});

test('a seat reads only its own share, whoever it names in the address', async () => {
    const ada = createGroupStateRouteSnapshotWithMember('room-1', 'ada', 'active');
    const bo = createGroupStateRouteSnapshotWithMember('room-1', 'bo', 'active');
    const routes = createRoutes({ ...ada, members: [...ada.members, ...bo.members] });
    for (const clientId of ['ada', 'bo']) {
        const response = await routes.readShare({ 'x-client-id': clientId }, `${sharePath}?seat=1&principalId=ada`);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
        assert.deepEqual(await response.json(), shares.get(clientId));
    }
    assert.deepEqual(routes.shareReads, [[3, 'ada'], [3, 'bo']]);
});

test('a member without a seat reads no share, and an unknown deal is not found', async () => {
    const watching = createRoutes(createGroupStateRouteSnapshotWithMember('room-1', 'cy', 'active'));
    assert.equal((await watching.readShare({ 'x-client-id': 'cy' })).status, 403);
    const routes = createRoutes(createGroupStateRouteSnapshotWithMember('room-1', 'ada', 'active'));
    const missing = await routes.readShare({ 'x-client-id': 'ada' }, `${path}/shares/4`);
    assert.deepEqual([missing.status, (await missing.json()).code], [404, 'deal-unavailable']);
    for (const deal of ['0', '-1', '1.5', 'first']) {
        assert.equal((await routes.readShare({ 'x-client-id': 'ada' }, `${path}/shares/${deal}`)).status, 400);
    }
});

test('a seat that left the room, a stranger, another room and nobody read no share', async () => {
    const routes = createRoutes(createGroupStateRouteSnapshotWithMember('room-1', 'ada', 'left'));
    assert.equal((await routes.readShare({ 'x-client-id': 'ada' })).status, 403);
    assert.equal((await routes.readShare({ 'x-client-id': 'bo' })).status, 403);
    assert.equal((await routes.readShare({ 'x-client-id': 'ada' }, sharePath.replace('room-1', 'room-2'))).status, 403);
    assert.equal((await routes.readShare({})).status, 401);
    assert.deepEqual(routes.shareReads, []);
});

const turnAlertPath = `${path}/turn-alerts/requests/turn-alert-request-0001`;
const { publicKey: p256dh } = generateVAPIDKeys();
const enable = { action: 'enable', subscription: { endpoint: 'https://web.push.apple.com/ada', p256dh, auth: 'A'.repeat(22) } };

test('a player decides about turn alerts under its own identity, and the answer names no device', async () => {
    const routes = createRoutes(createGroupStateRouteSnapshotWithMember('room-1', 'ada', 'active'));
    const response = await routes.send(JSON.stringify(enable), { 'x-client-id': 'ada' }, turnAlertPath);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await response.json(), { status: 'enabled' });
    assert.deepEqual(routes.turnAlertCommands, [
        { roomRef, principalId: 'ada', sessionId: 'ada-session', requestId: 'turn-alert-request-0001', change: enable }
    ]);
    assert.equal((await routes.send(JSON.stringify(enable), {}, turnAlertPath)).status, 401);
});

test('a malformed turn alert or one of an unknown push service is refused before the service', async () => {
    const routes = createRoutes(createGroupStateRouteSnapshotWithMember('room-1', 'ada', 'active'));
    const unsupported = { ...enable, subscription: { ...enable.subscription, endpoint: 'https://push.example.com/ada' } };
    for (const body of [{}, { ...enable, seat: 1 }, { action: 'disable' }, unsupported]) {
        assert.equal((await routes.send(JSON.stringify(body), { 'x-client-id': 'ada' }, turnAlertPath)).status, 400);
    }
    assert.deepEqual(routes.turnAlertCommands, []);
});

test('a server without a Web Push key says so', async () => {
    const routes = createRoutes(createGroupStateRouteSnapshotWithMember('room-1', 'ada', 'active'), false);
    const response = await routes.send(JSON.stringify(enable), { 'x-client-id': 'ada' }, turnAlertPath);
    assert.equal(response.status, 503);
    assert.equal((await response.json() as { code: string; }).code, 'turn-alerts-unavailable');
});
