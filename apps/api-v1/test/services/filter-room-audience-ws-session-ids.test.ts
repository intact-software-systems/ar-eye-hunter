import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { GroupPublicationAuthority } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import { newALEventRoute, newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { Group, GroupMember, GroupPresenceSession, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import { createTestGroup } from '../../../../packages/tests/create-test-group.ts';
import {
    filterRoomAudienceWsSessionIds,
    type FilterRoomAudienceWsSessionIdsInput
} from '../../src/services/filter-room-audience-ws-session-ids.ts';

const ROOM: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const GRANTED_TOPIC = 'room.feed';
/** Alice publishes; Bob subscribes; Carol is an active member who never subscribes; Dave's membership has ended. */
const SESSION_IDS = ['alice', 'bob', 'carol', 'dave'];

test('keeps the candidates the room\'s audience holds with a live generation, subscribed or not, in candidate order', async () => {
    const eligible = await filterRoomAudienceWsSessionIds({
        ...roomInput(['carol', 'bob', 'dave', 'erin']),
        readPublicationAuthority: () => Promise.resolve(createAuthority({ liveSessionIds: ['bob', 'carol', 'dave'] }))
    });

    // Dave left the room and Erin was never in it, though Dave's generation is live.
    assert.deepEqual(eligible, ['carol', 'bob']);
});

test('drops a candidate the room holds with no live generation anywhere', async () => {
    const eligible = await filterRoomAudienceWsSessionIds({
        ...roomInput(['bob', 'carol']),
        readPublicationAuthority: () => Promise.resolve(createAuthority({ liveSessionIds: ['bob'] }))
    });

    assert.deepEqual(eligible, ['bob']);
});

test('keeps nobody when the room has no snapshot, the read answers for another room, or the room is not active', async () => {
    const reads = [
        undefined,
        createAuthority({ liveSessionIds: SESSION_IDS, room: { ...ROOM, groupId: 'room-2' } }),
        createAuthority({ liveSessionIds: SESSION_IDS, group: { expiresAtEpochMs: 1 } })
    ];

    for (const authority of reads) {
        assert.deepEqual(
            await filterRoomAudienceWsSessionIds({ ...roomInput(['bob', 'carol']), readPublicationAuthority: () => Promise.resolve(authority) }),
            []
        );
    }
});

test('rejects when the authority read fails, so the row retries', async () => {
    await assert.rejects(filterRoomAudienceWsSessionIds({
        ...roomInput(['carol']),
        readPublicationAuthority: () => Promise.reject(new Error('the snapshot probe failed'))
    }));
});

/** Alice's handed-over send froze Bob and Carol; the read rejects unless a test names it. */
function roomInput(candidateSessionIds: readonly string[]): FilterRoomAudienceWsSessionIdsInput {
    return {
        message: frozenFeedMessage(),
        candidateSessionIds,
        recipientScope: { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId },
        capturedConnectionGenerationIds: null,
        readPublicationAuthority: () => Promise.reject(new Error('this test reads no publication authority')),
        nowEpochMs: Date.now()
    };
}

function frozenFeedMessage(): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'alice',
        route: newALEventRoute(GRANTED_TOPIC, ROOM.groupId, 'feed'),
        groupRef: ROOM,
        typeId: 'feed.v1',
        resource: { n: 1 }
    });
    return {
        ...message,
        targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: ['alice', 'bob', 'carol'], snapshotVersion: 4, granted: true }
    };
}

interface CreateAuthorityInput {
    readonly liveSessionIds: readonly string[];
    readonly room?: GroupRef;
    readonly group?: Partial<Group>;
}

function createAuthority(input: CreateAuthorityInput): GroupPublicationAuthority {
    const room = input.room ?? ROOM;
    const group = createTestGroup({ ...room, snapshotVersion: 4, presenceVersion: 1, activeMemberCount: 3, ...input.group });
    const snapshot: GroupSnapshot = {
        causalRevision: { groupRevision: 4, presenceRevision: 1 },
        group,
        members: SESSION_IDS.map((principalId): GroupMember => {
            const member = {
                ...room,
                principalId,
                role: principalId === 'alice' ? 'owner' : 'member',
                joined: group.created,
                updated: group.updated,
                removed: null,
                banned: null,
                invitedByPrincipalId: null,
                invitationExpiresAtEpochMs: null
            } as const;
            return principalId === 'dave'
                ? { ...member, status: 'left', left: group.updated }
                : { ...member, status: 'active', left: null };
        }),
        activeSessions: SESSION_IDS.map((sessionId): GroupPresenceSession => ({
            ...room,
            principalId: sessionId,
            sessionId,
            generationId: `generation-${sessionId}`,
            connectionGenerationId: `ws-generation-${sessionId}`,
            publicationKey: null,
            drainingAtEpochMs: null,
            generationVersion: 1,
            status: 'active',
            connectedAtEpochMs: 1,
            lastHeartbeatAtEpochMs: 2,
            expiresAtEpochMs: 4_000_000_000_000,
            disconnectedAtEpochMs: null,
            disconnectReason: null
        })),
        memberCount: 3,
        onlineMemberCount: 3,
        publicationGrants: [
            { ...room, principalId: 'alice', topics: { [GRANTED_TOPIC]: { publish: true, subscribe: true } }, updated: group.updated },
            { ...room, principalId: 'bob', topics: { [GRANTED_TOPIC]: { publish: false, subscribe: true } }, updated: group.updated }
        ]
    };
    return {
        snapshot,
        subscriptions: [{
            sessionId: 'bob',
            principalId: 'bob',
            topicId: GRANTED_TOPIC,
            connectionGenerationId: 'client-generation-bob',
            leaseExpiresAtEpochMs: Date.now() + 120_000
        }],
        liveSessionGenerations: Object.fromEntries(
            input.liveSessionIds.map((sessionId) => [sessionId, [`client-generation-${sessionId}`]])
        )
    };
}
