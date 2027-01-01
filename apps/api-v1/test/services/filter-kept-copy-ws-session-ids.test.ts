import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { newALBroadcastMessage, newALEventRoute } from '@shared/al-contracts/al-contract.ts';
import type { GroupMember, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import { createTestGroup } from '../../../../packages/tests/create-test-group.ts';
import { filterKeptCopyWsSessionIds } from '../../src/services/filter-kept-copy-ws-session-ids.ts';

const ROOM: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const NOW = 1_000_000;

test('a kept copy is judged by the principal its session is signed in as', async () => {
    assert.deepEqual(await filterFor([createMember('dora')], new Map([['session-1', 'dora'], ['session-2', 'erik']])), ['session-1']);
});

test('a kept copy is for no session without a socket here', async () => {
    assert.deepEqual(await filterFor([createMember('dora')], new Map()), []);
});

test('a kept copy is for no guest whose access has ended', async () => {
    const guest = (expiresAtEpochMs: number): GroupMember => ({
        ...createMember('dora'),
        guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs }
    });

    assert.deepEqual(await filterFor([guest(NOW + 1)], new Map([['session-1', 'dora']])), ['session-1']);
    assert.deepEqual(await filterFor([guest(NOW - 1)], new Map([['session-1', 'dora']])), []);
});

test('a kept copy is for nobody when the read answers for another room', async () => {
    const other = { ...ROOM, groupId: 'room-2' };
    assert.deepEqual(await filterFor([createMember('dora')], new Map([['session-1', 'dora']]), other), []);
});

async function filterFor(
    members: readonly GroupMember[],
    principalIdBySessionId: ReadonlyMap<string, string>,
    room: GroupRef = ROOM
): Promise<readonly string[]> {
    const group = createTestGroup({ ...room, snapshotVersion: 1, presenceVersion: 1, activeMemberCount: members.length });
    const snapshot: GroupSnapshot = {
        causalRevision: { groupRevision: 1, presenceRevision: 1 },
        group,
        members,
        activeSessions: [],
        memberCount: members.length,
        onlineMemberCount: 0,
        publicationGrants: []
    };
    return await filterKeptCopyWsSessionIds({
        message: newALBroadcastMessage({
            createdAtEpochMs: NOW,
            senderId: 'alice',
            route: newALEventRoute('room.chat', ROOM.groupId, 'message'),
            scope: 'room',
            typeId: 'chat.v1',
            resource: {},
            options: { groupRef: ROOM }
        }),
        candidateSessionIds: ['session-1', 'session-2'],
        recipientScope: undefined,
        capturedConnectionGenerationIds: null,
        principalIdBySessionId,
        grantedTopics: new WsGrantedTopicSet(),
        serverPeerId: 'server',
        readPublicationAuthority: () => Promise.resolve({ snapshot, subscriptions: [], liveSessionGenerations: {} }),
        nowEpochMs: NOW
    });
}

function createMember(principalId: string): GroupMember {
    const { created, updated } = createTestGroup({ ...ROOM, snapshotVersion: 1, presenceVersion: 1, activeMemberCount: 1 });
    return {
        ...ROOM,
        principalId,
        role: 'member',
        status: 'active',
        joined: created,
        updated,
        left: null,
        removed: null,
        banned: null,
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null
    };
}
