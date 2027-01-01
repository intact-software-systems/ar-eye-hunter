import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { GroupPublicationAuthority } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { newALBroadcastMessage, newALEventRoute } from '@shared/al-contracts/al-contract.ts';
import type { GroupMember, GroupRef } from '@shared/api/group-types.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { createTestGroup } from '../../../../packages/tests/create-test-group.ts';
import { TestWebSocket } from '../../../../packages/tests/shared/websocket/test-web-socket.ts';
import { createApiV1CapturedRecipientEligibilityFilters } from '../../src/composition/create-api-v1-captured-recipient-eligibility-filters.ts';
import { forgetAuthorisedWsConnection, rememberAuthorisedWsConnection } from '../../src/runtime/rtc-topology/authorised-ws-connection-registry.ts';

const ROOM: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const SCOPE = { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId };
const CONNECTION = { generationId: 'generation', generationStartedAtEpochMs: 100 };

test('the durable filter judges a room row by the room\'s live generations, the local filter by this instance\'s sockets, and the room-audience filter by the room\'s members too', async () => {
    // Bob is live in the room, with no socket on this instance.
    const filters = createApiV1CapturedRecipientEligibilityFilters({
        socketServer: new JsonWebSocketServer(),
        grantedTopics: new WsGrantedTopicSet(),
        serverPeerId: 'ws-server',
        readPublicationAuthority: () => Promise.resolve(createAuthority(['bob'])),
        readPrincipalSessions: () => Promise.reject(new Error('a room row reads no principal sessions')),
        nowEpochMs: Date.now
    });
    const captured = createCapturedChat(['bob', 'carol']);

    assert.deepEqual(await filters.durable(captured), ['bob']);
    assert.deepEqual(await filters.local(captured), []);
    // Bob's generation is live, but the room holds no member session of his.
    assert.deepEqual(await filters.roomAudience(captured), []);
});

test('the kept-copy filter keeps the sockets whose signed-in principal is a member of the room', async () => {
    const socketServer = new JsonWebSocketServer();
    connect(socketServer, 'session-1', 'dora');
    connect(socketServer, 'session-2', 'erik');
    try {
        const filters = createApiV1CapturedRecipientEligibilityFilters({
            socketServer,
            grantedTopics: new WsGrantedTopicSet(),
            serverPeerId: 'ws-server',
            readPublicationAuthority: () => Promise.resolve(createAuthority([], [createMember('dora')])),
            readPrincipalSessions: () => Promise.reject(new Error('a room row reads no principal sessions')),
            nowEpochMs: Date.now
        });

        assert.deepEqual(await filters.keptCopy(createCapturedChat(['session-1', 'session-2'])), ['session-1']);
    }
    finally {
        forgetAuthorisedWsConnection('session-1', CONNECTION.generationId);
        forgetAuthorisedWsConnection('session-2', CONNECTION.generationId);
    }
});

test('the durable, local and kept-copy filters judge a room.granted. topic by its grants, with no definition of it in the set', async () => {
    const socketServer = new JsonWebSocketServer();
    connect(socketServer, 'session-1', 'dora');
    try {
        // Dora is a member with a live session, and holds no grant.
        const authority = createAuthority(['session-1'], [createMember('alice'), createMember('dora')]);
        const filters = createApiV1CapturedRecipientEligibilityFilters({
            socketServer,
            grantedTopics: new WsGrantedTopicSet(),
            serverPeerId: 'ws-server',
            readPublicationAuthority: () => Promise.resolve(authority),
            readPrincipalSessions: () => Promise.reject(new Error('a room row reads no principal sessions')),
            nowEpochMs: Date.now
        });
        const judge = async (topicId: string) => {
            const captured = createCapturedChat(['session-1'], topicId);
            return [await filters.durable(captured), await filters.local(captured), await filters.keptCopy(captured)];
        };

        assert.deepEqual(await judge('room.granted.stage.show'), [[], [], []]);
        assert.deepEqual(await judge('room.stage.show'), [['session-1'], ['session-1'], ['session-1']]);
    }
    finally {
        forgetAuthorisedWsConnection('session-1', CONNECTION.generationId);
    }
});

/** Opens a socket the server registered for the session, signed in as the principal. */
function connect(server: JsonWebSocketServer, sessionId: string, principalId: string): void {
    const socket = new TestWebSocket(`ws://${sessionId}`);
    socket.open();
    server.connections.set(sessionId, new ConnectionContext({ id: sessionId, socket, ...CONNECTION }));
    const expiresAtEpochMs = Date.now() + 60_000;
    rememberAuthorisedWsConnection(sessionId, CONNECTION.generationId, {
        generationVersion: 1,
        connection: {
            ...CONNECTION,
            authSession: { clientId: principalId, username: principalId, sessionId, issuedAtEpochMs: 1, expiresAtEpochMs },
            scope: SCOPE,
            principalId,
            clientInstanceId: 'instance',
            displayName: principalId,
            userAgent: null,
            platform: 'web',
            capabilities: [],
            expiresAtEpochMs
        }
    });
}

function createCapturedChat(candidateSessionIds: readonly string[], topicId = 'room.chat') {
    return {
        message: newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'alice',
            route: newALEventRoute(topicId, ROOM.groupId, 'chat'),
            scope: 'room',
            typeId: 'chat.v1',
            resource: {},
            options: { groupRef: ROOM }
        }),
        candidateSessionIds,
        recipientScope: SCOPE,
        capturedConnectionGenerationIds: null
    };
}

function createMember(principalId: string): GroupMember {
    const { created, updated } = createTestGroup(ROOM);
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

function createAuthority(liveSessionIds: readonly string[], members: readonly GroupMember[] = []): GroupPublicationAuthority {
    const group = createTestGroup(ROOM);
    return {
        snapshot: {
            causalRevision: { groupRevision: 1, presenceRevision: 1 },
            group,
            members,
            activeSessions: [],
            memberCount: members.length,
            onlineMemberCount: 0,
            publicationGrants: []
        },
        subscriptions: [],
        liveSessionGenerations: Object.fromEntries(liveSessionIds.map((sessionId) => [sessionId, [`generation-${sessionId}`]]))
    };
}
