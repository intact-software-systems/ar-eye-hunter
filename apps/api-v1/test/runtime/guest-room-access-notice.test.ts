import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { computeViewInvalidationPublication } from '@shared-server/rallar-system/websocket/outbox/compute-view-invalidation-publication.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';

import { allowsGuestRoomFrame } from '../../src/runtime/room-guest-frame-policy.ts';
import { createGroupStateRouteSnapshotWithMember, TEST_GROUP_SCOPE } from '../group-state/group-state-route-test-runtime.ts';

const guest = { roomRef: { ...TEST_GROUP_SCOPE, groupId: 'market' }, clientId: 'guest', sessionId: 'guest-session' };
const context = {
    direction: 'outbound' as const,
    guest,
    snapshot: createGroupStateRouteSnapshotWithMember('market', 'guest', 'active'),
    now: 100
};

function notice(resource: 'room-access' | 'room-event' | 'room-move-list' | 'room-viewing' | 'guest-booking') {
    const publication = computeViewInvalidationPublication({
        scope: TEST_GROUP_SCOPE,
        groupId: guest.roomRef.groupId,
        principalIds: [guest.clientId],
        resource,
        changeId: 'requested',
        createdAtEpochMs: context.now,
        retentionMs: 10_000,
        serviceId: 'server',
        traceId: 'test'
    });
    return decodePersistedALMessage(publication.outbox[0]!.entry.resource);
}

test('a guest socket receives its own room access changes as well as event updates', () => {
    assert.equal(allowsGuestRoomFrame(notice('room-event'), context), true);
    assert.equal(allowsGuestRoomFrame(notice('room-access'), context), true);
});

test('a guest socket receives the notices of its room move list and of its room viewing', () => {
    assert.equal(allowsGuestRoomFrame(notice('room-move-list'), context), true);
    assert.equal(allowsGuestRoomFrame(notice('room-viewing'), context), true);
});

test.each(['room-access', 'room-move-list', 'room-viewing'] as const)(
    'a guest cannot send a %s notice or receive one for another principal, room or scope',
    (resource) => {
        const frame = notice(resource);
        const spoof = { ...frame, id: { ...frame.id, senderId: guest.sessionId } };
        assert.equal(allowsGuestRoomFrame(spoof, { ...context, direction: 'inbound' }), false);
        assert.equal(allowsGuestRoomFrame(notice('guest-booking'), context), false);
        assert.equal(allowsGuestRoomFrame(frame, { ...context, guest: { ...guest, clientId: 'other' } }), false);
        for (const key of ['applicationId', 'workspaceId', 'groupId']) {
            const roomRef = { ...guest.roomRef, [key]: 'other' };
            assert.equal(allowsGuestRoomFrame(frame, { ...context, guest: { ...guest, roomRef } }), false);
        }
    }
);
