import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import {
    createGroupStateRouteSnapshot,
    createGroupStateRouteSnapshotWithMember,
    createGroupStateRouteTestRuntime,
    createLiveGroupStateRouteAuthSession,
    TEST_GROUP_SCOPE
} from './group-state-route-test-runtime.ts';

const ROOM_REF = { ...TEST_GROUP_SCOPE, groupId: 'room-1' };
const CHECKPOINT_PATH = '/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/checkpoint';
const CHECKPOINT = { revision: 2, value: { drawing: 'bridge' } };

function storedCheckpoint(ref: GroupRef) {
    return {
        entry: { key: 'checkpoint', value: '{}', expireAtTimestamp: 0, updatedTimestamp: '', revision: 1 },
        value: { ...ref, checkpoint: CHECKPOINT }
    };
}

function foundSnapshot(snapshot: GroupSnapshot) {
    return async () => ({ status: 'found' as const, source: 'durable' as const, snapshot });
}

test('a member reads the room checkpoint, and null before the first save', async () => {
    const reads: GroupRef[] = [];
    let stored = true;
    const { app } = createGroupStateRouteTestRuntime({
        strictReadAuthorization: true,
        session: createLiveGroupStateRouteAuthSession('alice'),
        readGroupSnapshot: foundSnapshot(createGroupStateRouteSnapshot('room-1', ['alice'])),
        findGroupCheckpointEntry: async (ref) => {
            reads.push(ref);
            return stored ? storedCheckpoint(ref) : undefined;
        }
    });

    const saved = await app.request(CHECKPOINT_PATH, { headers: { authorization: 'Bearer token' } });
    stored = false;
    const empty = await app.request(CHECKPOINT_PATH, { headers: { authorization: 'Bearer token' } });

    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { checkpoint: CHECKPOINT });
    assert.equal(saved.headers.get('cache-control'), 'private, no-store');
    assert.equal(empty.status, 200);
    assert.deepEqual(await empty.json(), { checkpoint: null });
    assert.deepEqual(reads, [ROOM_REF, ROOM_REF]);
});

test('strict reads refuse a non-member before the checkpoint row is read', async () => {
    const { app } = createGroupStateRouteTestRuntime({
        strictReadAuthorization: true,
        session: createLiveGroupStateRouteAuthSession('mallory'),
        readGroupSnapshot: foundSnapshot(createGroupStateRouteSnapshot('room-1', ['alice'])),
        findGroupCheckpointEntry: () => Promise.reject(new Error('A refused reader reached the checkpoint row'))
    });

    const response = await app.request(CHECKPOINT_PATH, { headers: { authorization: 'Bearer token' } });

    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'group-policy-denied');
});

test('a seated room guest reads the checkpoint, and an unseated one is refused', async () => {
    const credential = await toRoomGuestCredential(ROOM_REF, 'ab'.repeat(32));
    const headers = { authorization: 'Bearer ' + credential.accessToken, 'x-client-id': credential.clientId };
    const snapshot = createGroupStateRouteSnapshotWithMember('room-1', credential.clientId, 'active');
    const seat = { ...snapshot.members[0]!, guestLease: { admittedAtEpochMs: 100, expiresAtEpochMs: 150 } };
    let seated = true;
    const { app } = createGroupStateRouteTestRuntime({
        installStateAuthentication: false,
        strictReadAuthorization: true,
        requireApiAuthSession: async () => {
            throw new Error('Guest cannot use account authentication');
        },
        nowEpochMs: () => 120,
        readGroupSnapshot: async () => ({
            status: 'found',
            source: 'durable',
            snapshot: { ...snapshot, members: seated ? [seat] : [] }
        }),
        findGroupCheckpointEntry: async (ref) => storedCheckpoint(ref)
    });

    const admitted = await app.request(CHECKPOINT_PATH, { headers });
    seated = false;
    const refused = await app.request(CHECKPOINT_PATH, { headers });

    assert.equal(admitted.status, 200);
    assert.deepEqual(await admitted.json(), { checkpoint: CHECKPOINT });
    assert.equal(refused.status, 403);
});

test('a missing group answers 404 without reading a checkpoint', async () => {
    const { app } = createGroupStateRouteTestRuntime({
        readGroupSnapshot: async () => ({ status: 'not-found', source: 'durable' }),
        findGroupCheckpointEntry: () => Promise.reject(new Error('A missing group reached the checkpoint row'))
    });

    const response = await app.request(CHECKPOINT_PATH);

    assert.equal(response.status, 404);
});
