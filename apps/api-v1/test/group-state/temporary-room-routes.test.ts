import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';
import { Either } from '@shared/resilience/Either.ts';

import { createGroupStateRouteSnapshotWithMember, createGroupStateRouteTestRuntime } from './group-state-route-test-runtime.ts';

const scopePath = '/api/state/apps/app-1/workspaces/workspace-1';
const invitationSecret = '03'.repeat(32);

function guestHex(): string {
    return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const eventLimits = {
    defaultCapacity: 4,
    maximumCapacity: 6,
    lifetimeMs: 60_000,
    emptyReturnWindowMs: 1_000,
    creationWindowMs: 60_000,
    creationLimit: 10,
    creationLimitPerAddress: 10,
    maximumCourts: 2
};

test('an invitation preview reveals only the name and seat availability and expires at its deadline', async () => {
    const snapshot = createGroupStateRouteSnapshotWithMember('court', 'alice', 'active');
    const guestInvitation = { verifier: await hashRoomInvitationSecret(invitationSecret), expiresAtEpochMs: 200 };
    let now = 199;
    const runtime = createGroupStateRouteTestRuntime({
        nowEpochMs: () => now,
        installStateAuthentication: false,
        groupService: {
            readCurrentSnapshot: async () => ({
                ...snapshot,
                group: {
                    ...snapshot.group,
                    displayName: 'Court',
                    activeMemberCount: 1,
                    maxMembers: 6,
                    guestInvitation
                }
            })
        }
    });
    const preview = (secret: string) =>
        runtime.app.request(scopePath + '/groups/court/guests/preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ invitationSecret: secret })
        });
    const response = await preview(invitationSecret);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { displayName: 'Court', capacity: 6, availableSeats: 5 });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await preview('05'.repeat(32))).status, 404);
    now = 200;
    assert.equal((await preview(invitationSecret)).status, 404);
});

test('an application that has not enabled temporary games refuses anonymous creation', async () => {
    const runtime = createGroupStateRouteTestRuntime({ installStateAuthentication: false });
    const response = await runtime.app.request(scopePath + '/temporary-rooms/requests/create-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invitationVerifier: await hashRoomInvitationSecret(invitationSecret), guestSecret: '01'.repeat(32) })
    });
    assert.equal(response.status, 403);
});

test('the anonymous creation route treats an excessive seat count as an invalid client request', async () => {
    const runtime = createGroupStateRouteTestRuntime({
        installStateAuthentication: false,
        temporaryRoomPolicies: {
            'app-1': {
                defaultCapacity: 4,
                maximumCapacity: 5,
                lifetimeMs: 60_000,
                emptyReturnWindowMs: 1_000,
                creationWindowMs: 60_000,
                creationLimit: 10,
                creationLimitPerAddress: 10
            }
        }
    });
    const response = await runtime.app.request(scopePath + '/temporary-rooms/requests/capacity-validation-request-1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ capacity: 6, invitationVerifier: '03'.repeat(32), guestSecret: '01'.repeat(32) })
    });
    assert.equal(response.status, 400);
});

test('a valid invitation to a retired event stays unavailable while its room cleanup is pending', async () => {
    const snapshot = createGroupStateRouteSnapshotWithMember('park', 'owner', 'active');
    const guestInvitation = { verifier: await hashRoomInvitationSecret(invitationSecret), expiresAtEpochMs: 500 };
    const runtime = createGroupStateRouteTestRuntime({
        installStateAuthentication: false,
        nowEpochMs: () => 100,
        isTemporaryGroupAvailable: async () => false,
        groupService: {
            readCurrentSnapshot: async () => ({
                ...snapshot,
                group: { ...snapshot.group, guestInvitation, eventRoom: { lobbyGroupId: 'park', organizerPlaying: false, emptyReturnWindowMs: 45_000 } }
            })
        }
    });
    const response = await runtime.app.request(scopePath + '/groups/park/guests/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invitationSecret })
    });
    assert.equal(response.status, 404);
});

test('an empty private game ends previews, guest reads and replayed redemption at its return cutoff', async () => {
    let now = 199;
    const ref = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'court' };
    const guestSecret = '05'.repeat(32);
    const credential = await toRoomGuestCredential(ref, guestSecret);
    const previous = createGroupStateRouteSnapshotWithMember('court', credential.clientId, 'active');
    const guestInvitation = { verifier: await hashRoomInvitationSecret(invitationSecret), expiresAtEpochMs: 500 };
    const snapshot = {
        ...previous,
        group: { ...previous.group, guestInvitation, temporaryPlayerRoom: true as const },
        members: previous.members.map((member) => ({ ...member, guestLease: { admittedAtEpochMs: 0, expiresAtEpochMs: 14_400_000 } }))
    };
    const runtime = createGroupStateRouteTestRuntime({
        installStateAuthentication: false,
        nowEpochMs: () => now,
        isTemporaryGroupAvailable: async (_group, at) => at < 200,
        groupService: { readCurrentSnapshot: async () => snapshot },
        readGroupSnapshot: async () => ({ source: 'durable', status: 'found', snapshot }),
        writeGuestAdmission: async () => Either.ofRight({ status: 'ok', result: { snapshot, event: null } })
    });
    const groupPath = scopePath + '/groups/court';
    const post = (path: string, body: object) =>
        runtime.app.request(groupPath + path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
    const preview = () => post('/guests/preview', { invitationSecret });
    const redeem = () => post('/guests/requests/repeated-valid-redemption', { invitationSecret, guestSecret });
    const read = () => runtime.app.request(groupPath, { headers: { Authorization: 'Bearer ' + credential.accessToken, 'x-client-id': credential.clientId } });
    assert.equal((await preview()).status, 200);
    assert.equal((await redeem()).status, 200);
    assert.equal((await read()).status, 200);
    now++;
    assert.equal((await preview()).status, 404);
    assert.equal((await redeem()).status, 403);
    assert.equal((await read()).status, 403);
});

test('guest event creation requires an application opt-in independent of ordinary temporary games', async () => {
    const runtime = createGroupStateRouteTestRuntime({ installStateAuthentication: false });
    const response = await runtime.app.request(scopePath + '/guest-events/requests/create-event-disabled', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guestSecret: '01'.repeat(32), invitationVerifier: '02'.repeat(32), courtCapacities: [2, 2] })
    });
    assert.equal(response.status, 403);
});

test('guest event creation enforces the application limits before creating rooms', async () => {
    let writes = 0;
    const runtime = createGroupStateRouteTestRuntime({
        installStateAuthentication: false,
        guestEventPolicies: { 'app-1': eventLimits },
        createGuestEvent: {
            submit: async () => {
                writes++;
                throw new Error('Unexpected write');
            }
        }
    });
    const input = { guestSecret: '01'.repeat(32), invitationVerifier: '02'.repeat(32), courtCapacities: [2, 2] };
    for (
        const invalid of [
            { capacity: 7 },
            { courtCapacities: [] },
            { courtActivities: ['hex', 'checkers'] },
            { courtCapacities: [1, 1, 1] },
            { courtCapacities: [7] },
            { courtCapacities: [0] },
            { lifetimeMs: 60_001 },
            { lifetimeMs: null },
            { invitationVerifier: await hashRoomInvitationSecret(input.guestSecret) },
            { guestHosted: true }
        ]
    ) {
        const response = await runtime.app.request(scopePath + '/guest-events/requests/create-event-limits-0001', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...input, ...invalid })
        });
        assert.equal(response.status, 400);
    }
    assert.equal(writes, 0);
});

test('temporary room and guest event creation outside the configured workspace is forbidden before reading state or submitting admission', async () => {
    const runtime = createGroupStateRouteTestRuntime({
        installStateAuthentication: false,
        temporaryRoomPolicies: { 'app-1': { ...eventLimits, workspaceId: 'workspace-2' } },
        guestEventPolicies: { 'app-1': { ...eventLimits, workspaceId: 'workspace-2' } },
        groupService: {
            readCurrentSnapshot: async () => {
                throw new Error('Out-of-scope snapshot read');
            }
        },
        createGuestEvent: {
            submit: async () => {
                throw new Error('Out-of-scope event submission');
            }
        }
    });
    const room = await runtime.app.request(scopePath + '/temporary-rooms/requests/create-room-wrong-scope', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guestSecret: '01'.repeat(32), invitationVerifier: '02'.repeat(32) })
    });
    assert.equal(room.status, 403);
    const response = await runtime.app.request(scopePath + '/guest-events/requests/create-event-wrong-scope', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guestSecret: '01'.repeat(32), invitationVerifier: '02'.repeat(32), courtCapacities: [2] })
    });
    assert.equal(response.status, 403);
});

const RATE_LIMIT_POLICY = {
    defaultCapacity: 4,
    maximumCapacity: 4,
    lifetimeMs: 60_000,
    emptyReturnWindowMs: 1_000,
    creationWindowMs: 60_000
};

test('temporary room creation refuses a per-address burst before the per-application cap, without draining it', async () => {
    const applicationId = 'rate-addr-app';
    const runtime = createGroupStateRouteTestRuntime({
        installStateAuthentication: false,
        temporaryRoomPolicies: { [applicationId]: { ...RATE_LIMIT_POLICY, creationLimit: 3, creationLimitPerAddress: 1 } },
        groupService: { readCurrentSnapshot: async () => undefined },
        writeTemporaryRoomCreation: async () => {
            throw new Error('Temporary room write is not under test here.');
        }
    });
    const base = `/api/state/apps/${applicationId}/workspaces/workspace-1/temporary-rooms/requests/`;
    const create = (address: string) =>
        runtime.app.request(base + crypto.randomUUID(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-forwarded-for': address },
            body: JSON.stringify({ guestSecret: guestHex(), invitationVerifier: guestHex(), capacity: 4 })
        });
    assert.notEqual((await create('203.0.113.1')).status, 429); // address A, application 1/3
    assert.equal((await create('203.0.113.1')).status, 429); // address A again: the per-address cap of 1
    assert.notEqual((await create('203.0.113.2')).status, 429); // address B: A's refusal did not spend an application place
    assert.notEqual((await create('203.0.113.3')).status, 429); // address C, application 3/3
    assert.equal((await create('203.0.113.4')).status, 429); // address D is fresh, but the application cap is reached
});

test('temporary room creation skips the per-address cap when no trusted header names the caller', async () => {
    const applicationId = 'rate-anon-app';
    const runtime = createGroupStateRouteTestRuntime({
        installStateAuthentication: false,
        temporaryRoomPolicies: { [applicationId]: { ...RATE_LIMIT_POLICY, creationLimit: 2, creationLimitPerAddress: 1 } },
        groupService: { readCurrentSnapshot: async () => undefined },
        writeTemporaryRoomCreation: async () => {
            throw new Error('Temporary room write is not under test here.');
        }
    });
    const base = `/api/state/apps/${applicationId}/workspaces/workspace-1/temporary-rooms/requests/`;
    const create = () =>
        runtime.app.request(base + crypto.randomUUID(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ guestSecret: guestHex(), invitationVerifier: guestHex(), capacity: 4 })
        });
    assert.notEqual((await create()).status, 429); // 1/2: a per-address cap of 1 would refuse the next were it applied
    assert.notEqual((await create()).status, 429); // 2/2: it is not, so the unknown address reaches the application cap
    assert.equal((await create()).status, 429); // the application cap of 2 is reached
});

test('a refused temporary-room creation answers a readable message and the limiter\'s real wait, not the window', async () => {
    const applicationId = 'busy-message-app';
    const runtime = createGroupStateRouteTestRuntime({
        installStateAuthentication: false,
        temporaryRoomPolicies: {
            [applicationId]: {
                defaultCapacity: 4,
                maximumCapacity: 4,
                lifetimeMs: 60_000,
                emptyReturnWindowMs: 1_000,
                creationWindowMs: 60_000,
                creationLimit: 2,
                creationLimitPerAddress: 10
            }
        },
        groupService: { readCurrentSnapshot: async () => undefined },
        writeTemporaryRoomCreation: async () => {
            throw new Error('Temporary room write is not under test here.');
        }
    });
    const base = `/api/state/apps/${applicationId}/workspaces/workspace-1/temporary-rooms/requests/`;
    const create = () =>
        runtime.app.request(base + crypto.randomUUID(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ guestSecret: guestHex(), invitationVerifier: guestHex(), capacity: 4 })
        });
    await create(); // spends the 2 application places, then the write stub fails (non-429)
    await create();
    const refused = await create();
    assert.equal(refused.status, 429);
    const body = await refused.json() as { message: string; retry: { retryAfterMs: number; }; };
    assert.equal(body.message, 'Many rooms are being started right now. Try again in a moment.');
    // The real wait to the next place (one token at 2 per 60 s) is about 30 s, well under the 60 s window.
    assert.ok(body.retry.retryAfterMs > 0, 'a refused creation names a positive wait');
    assert.ok(body.retry.retryAfterMs < 60_000, 'the wait is the limiter refill, not the whole window');
    assert.equal(refused.headers.get('Retry-After'), String(Math.ceil(body.retry.retryAfterMs / 1_000)));
});

test('guest courts accept only complete activity selections enabled by their application', async () => {
    const submitted: (string | undefined)[][] = [];
    const runtime = createGroupStateRouteTestRuntime({
        installStateAuthentication: false,
        guestEventPolicies: { 'app-1': { ...eventLimits, courtActivities: ['checkers', 'hex'] } },
        groupService: { readCurrentSnapshot: async () => undefined },
        createGuestEvent: {
            async submit({ command }) {
                submitted.push(command.courts.map((court) => court.activity));
                throw new TypeError('Simulated owner rejection');
            }
        }
    });
    const submit = (courtActivities: string[]) =>
        runtime.app.request(scopePath + '/guest-events/requests/create-selected-event', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ guestSecret: '01'.repeat(32), invitationVerifier: '02'.repeat(32), courtCapacities: [2, 2], courtActivities })
        });
    assert.equal((await submit(['hex'])).status, 400);
    assert.equal((await submit(['hex', 'rapid-checkers'])).status, 400);
    await submit(['hex', 'checkers']);
    assert.deepEqual(submitted, [['hex', 'checkers']]);
});
