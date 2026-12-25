import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { GroupMemberStatus } from '@shared/api/group-types.ts';
import type { RallarCrdtDocumentRef } from '@shared/crdt/mod.ts';

import { createApiCrdtDocumentAccessAuthorizer, createApiCrdtDocumentAuthorizer } from '../../../src/crdt/create-api-crdt-document-authorizer.ts';
import { appendCommand } from '../crdt-api-test-fixtures.ts';

const NOW = 10_000;
const ROOM_DOCUMENT: RallarCrdtDocumentRef = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    scope: 'room',
    documentType: 'checklist',
    documentId: 'document-1',
    roomRef: {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId: 'group-1'
    }
};

test(
    'document authorizer rejects an audience mismatch before state and clock reads',
    async () => {
        const events: string[] = [];
        const authorize = createApiCrdtDocumentAuthorizer({
            readGroupSnapshot: () => {
                events.push('group');
                return Promise.resolve(undefined);
            },
            readClientSnapshot: () => {
                events.push('client');
                return Promise.resolve(undefined);
            },
            nowEpochMs: () => {
                events.push('clock');
                return NOW;
            }
        });

        const command = await appendCommand({
            now: NOW,
            commandId: 'audience-command',
            updateId: 'audience-update',
            actor: {
                actorId: 'client-1',
                principalId: 'alice',
                sessionId: 'session-1',
                serverId: 'server-1'
            }
        });
        const result = await authorize(
            {
                ...command,
                responseAudience: {
                    kind: 'room',
                    senderSessionId: 'session-1',
                    topicId: 'room.crdt',
                    contextId: 'another-group'
                }
            },
            {
                clientId: 'client-1',
                username: 'alice',
                sessionId: 'session-1',
                expiresAtEpochMs: NOW + 1_000
            }
        );

        assert.deepEqual(result, { allowed: false, code: 'authorization-scope-denied', publicationAuthority: null });
        assert.deepEqual(events, []);
    }
);

test('room authority reads membership before one current-session expiry clock', async () => {
    const events: string[] = [];
    const authorizeDocumentAccess = createApiCrdtDocumentAccessAuthorizer({
        readGroupSnapshot: () => {
            events.push('group');
            return Promise.resolve({
                group: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'group-1' },
                members: [{ principalId: 'alice', status: 'active', role: 'member' }],
                activeSessions: [
                    {
                        principalId: 'alice',
                        sessionId: 'old-session',
                        status: 'active',
                        expiresAtEpochMs: NOW + 1_000
                    },
                    {
                        principalId: 'alice',
                        sessionId: 'session-1',
                        status: 'active',
                        expiresAtEpochMs: NOW + 1_000
                    }
                ]
            });
        },
        readClientSnapshot: () => Promise.resolve(undefined),
        nowEpochMs: () => {
            events.push('clock');
            return NOW;
        }
    });
    const result = await authorizeDocumentAccess({
        document: ROOM_DOCUMENT,
        actorPrincipalId: 'alice',
        sessionId: 'session-1'
    });

    assert.deepEqual(result, {
        allowed: true,
        code: 'allowed',
        publicationAuthority: {
            recipientScope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
            admittedAudience: ['old-session', 'session-1']
        }
    });
    assert.deepEqual(events, ['group', 'clock']);
});

test('room authority refuses an expired or disconnected session and admits neither to the audience', async () => {
    const sessions = [
        { principalId: 'alice', sessionId: 'session-1', status: 'active' as const, expiresAtEpochMs: NOW + 1_000 },
        { principalId: 'alice', sessionId: 'expired-session', status: 'active' as const, expiresAtEpochMs: NOW },
        { principalId: 'alice', sessionId: 'disconnected-session', status: 'disconnected' as const, expiresAtEpochMs: NOW + 1_000 }
    ];
    const authorizeDocumentAccess = createApiCrdtDocumentAccessAuthorizer({
        readGroupSnapshot: () =>
            Promise.resolve({
                group: ROOM_DOCUMENT.roomRef!,
                members: [{ principalId: 'alice', status: 'active' as const, role: 'member' as const }],
                activeSessions: sessions
            }),
        readClientSnapshot: () => Promise.resolve(undefined),
        nowEpochMs: () => NOW
    });
    const authorize = (sessionId: string) => authorizeDocumentAccess({ document: ROOM_DOCUMENT, actorPrincipalId: 'alice', sessionId });

    assert.deepEqual(await authorize('expired-session'), {
        allowed: false,
        code: 'authorization-scope-denied',
        publicationAuthority: null
    });
    assert.deepEqual(await authorize('disconnected-session'), {
        allowed: false,
        code: 'authorization-scope-denied',
        publicationAuthority: null
    });
    assert.deepEqual(await authorize('session-1'), {
        allowed: true,
        code: 'allowed',
        publicationAuthority: {
            recipientScope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
            admittedAudience: ['session-1']
        }
    });
});

test('principal authority reads current client before one session expiry clock', async () => {
    const events: string[] = [];
    const authorizeDocumentAccess = createApiCrdtDocumentAccessAuthorizer({
        readGroupSnapshot: () => Promise.resolve(undefined),
        readClientSnapshot: () => {
            events.push('client');
            return Promise.resolve({
                principal: {
                    applicationId: 'app-1',
                    workspaceId: 'workspace-1',
                    principalId: 'alice',
                    status: 'active'
                },
                activeSessions: [
                    {
                        sessionId: 'old-session',
                        generationId: 'generation-old',
                        connectionId: null,
                        generationVersion: 3,
                        transport: 'http',
                        status: 'active',
                        expiresAtEpochMs: NOW + 1_000
                    },
                    {
                        sessionId: 'session-1',
                        generationId: 'generation-1',
                        connectionId: 'generation-1',
                        generationVersion: 7,
                        transport: 'ws',
                        status: 'active',
                        expiresAtEpochMs: NOW + 1_000
                    }
                ]
            });
        },
        nowEpochMs: () => {
            events.push('clock');
            return NOW;
        }
    });
    const result = await authorizeDocumentAccess({
        document: {
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            scope: 'principal',
            documentType: 'checklist',
            documentId: 'document-2',
            principalId: 'alice'
        },
        actorPrincipalId: 'alice',
        sessionId: 'session-1'
    });

    assert.deepEqual(result, {
        allowed: true,
        code: 'allowed',
        publicationAuthority: {
            recipientScope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
            admittedAudience: ['old-session', 'session-1'],
            admittedConnections: { 'session-1': { generationId: 'generation-1', generationVersion: 7 } }
        }
    });
    assert.deepEqual(events, ['client', 'clock']);
});

test('CRDT room authority refuses a snapshot returned from another workspace', async () => {
    const authorizeDocumentAccess = createApiCrdtDocumentAccessAuthorizer({
        readGroupSnapshot: () =>
            Promise.resolve({
                group: { applicationId: 'app-1', workspaceId: 'other-workspace', groupId: 'group-1' },
                members: [{ principalId: 'alice', status: 'active', role: 'member' }],
                activeSessions: [{
                    principalId: 'alice',
                    sessionId: 'session-1',
                    status: 'active',
                    expiresAtEpochMs: NOW + 1_000
                }]
            }),
        readClientSnapshot: () => Promise.resolve(undefined),
        nowEpochMs: () => NOW
    });

    assert.deepEqual(
        await authorizeDocumentAccess({
            document: ROOM_DOCUMENT,
            actorPrincipalId: 'alice',
            sessionId: 'session-1'
        }),
        { allowed: false, code: 'authorization-scope-denied', publicationAuthority: null }
    );
});

test('room spectators may read CRDT but fresh mutation authority refuses their writes', async () => {
    let role: 'member' | 'spectator' = 'spectator';
    const dependencies = {
        readGroupSnapshot: () =>
            Promise.resolve({
                group: ROOM_DOCUMENT.roomRef!,
                members: [{ principalId: 'alice', status: 'active' as const, role }],
                activeSessions: [{ principalId: 'alice', sessionId: 'session-1', status: 'active' as const, expiresAtEpochMs: NOW + 1_000 }]
            }),
        readClientSnapshot: () => Promise.resolve(undefined),
        nowEpochMs: () => NOW
    };
    const read = createApiCrdtDocumentAccessAuthorizer(dependencies);
    const write = createApiCrdtDocumentAuthorizer(dependencies);
    const command = await appendCommand({
        now: NOW,
        commandId: 'spectator-command',
        updateId: 'spectator-update',
        actor: { actorId: 'alice', principalId: 'alice', sessionId: 'session-1', serverId: 'server-1' }
    });
    const roomCommand = {
        ...command,
        document: ROOM_DOCUMENT,
        responseAudience: { kind: 'room' as const, senderSessionId: 'session-1', topicId: 'room.crdt', contextId: 'group-1' }
    };
    const session = { clientId: 'alice', username: 'alice', sessionId: 'session-1', expiresAtEpochMs: NOW + 1_000 };
    assert.equal((await read({ document: ROOM_DOCUMENT, actorPrincipalId: 'alice', sessionId: 'session-1' })).allowed, true);
    assert.equal((await write(roomCommand, session)).allowed, false);
    role = 'member';
    assert.equal((await write(roomCommand, session)).allowed, true);
    role = 'spectator';
    assert.equal((await write(roomCommand, session)).allowed, false);
});

test('app and principal write authority match the client id and never the username', async () => {
    const authorize = createApiCrdtDocumentAuthorizer({
        readGroupSnapshot: () => Promise.resolve(undefined),
        readClientSnapshot: (ref) =>
            Promise.resolve({
                principal: { ...ref, status: 'active' as const },
                activeSessions: ref.principalId === 'client-1'
                    ? [{
                        sessionId: 'session-1',
                        generationId: 'generation-1',
                        generationVersion: 1,
                        transport: 'ws' as const,
                        connectionId: 'generation-1',
                        status: 'active' as const,
                        expiresAtEpochMs: NOW + 1_000
                    }]
                    : []
            }),
        nowEpochMs: () => NOW
    });
    const command = await appendCommand({
        now: NOW,
        commandId: 'client-scope-command',
        updateId: 'client-scope-update',
        actor: { actorId: 'client-1', principalId: 'alice', sessionId: 'session-1', serverId: 'server-1' }
    });
    const session = { clientId: 'client-1', username: 'alice', sessionId: 'session-1', expiresAtEpochMs: NOW + 1_000 };
    const isWriteAllowed = async (scope: 'app' | 'principal', contextId: string): Promise<boolean> => {
        const base = { applicationId: 'app-1', workspaceId: 'workspace-1', documentType: 'checklist', documentId: 'document-1' };
        const document: RallarCrdtDocumentRef = scope === 'app'
            ? { ...base, scope }
            : { ...base, scope, principalId: contextId };
        const responseAudience = { kind: scope, senderSessionId: 'session-1', topicId: 'app.crdt', contextId };
        return (await authorize({ ...command, document, responseAudience }, session)).allowed;
    };

    assert.equal(await isWriteAllowed('app', 'app-1'), true, 'an app document');
    assert.equal(await isWriteAllowed('principal', 'client-1'), true, 'the own principal document');
    assert.equal(await isWriteAllowed('principal', 'client-2'), false, 'the document of another account');
    assert.equal(await isWriteAllowed('principal', 'alice'), false, 'an account with this username as its client id');
});

test('room write authority finds a self-registered member by client id and nobody by username', async () => {
    const command = await appendCommand({
        now: NOW,
        commandId: 'self-registered-command',
        updateId: 'self-registered-update',
        actor: { actorId: 'client-1', principalId: 'alice', sessionId: 'session-1', serverId: 'server-1' }
    });
    const roomCommand = {
        ...command,
        document: ROOM_DOCUMENT,
        responseAudience: { kind: 'room' as const, senderSessionId: 'session-1', topicId: 'room.crdt', contextId: 'group-1' }
    };
    const session = { clientId: 'client-1', username: 'alice', sessionId: 'session-1', expiresAtEpochMs: NOW + 1_000 };
    const isWriteAllowed = async (memberPrincipalId: string, status: GroupMemberStatus): Promise<boolean> => {
        const authorize = createApiCrdtDocumentAuthorizer({
            readGroupSnapshot: () =>
                Promise.resolve({
                    group: ROOM_DOCUMENT.roomRef!,
                    members: [{ principalId: memberPrincipalId, status, role: 'member' }],
                    activeSessions: [{
                        principalId: memberPrincipalId,
                        sessionId: 'session-1',
                        status: 'active',
                        expiresAtEpochMs: NOW + 1_000
                    }]
                }),
            readClientSnapshot: () => Promise.resolve(undefined),
            nowEpochMs: () => NOW
        });
        return (await authorize(roomCommand, session)).allowed;
    };

    assert.equal(await isWriteAllowed('client-1', 'active'), true, 'the active member');
    assert.equal(await isWriteAllowed('client-1', 'removed'), false, 'a removed member');
    assert.equal(await isWriteAllowed('client-2', 'active'), false, 'an account that is not a member');
    assert.equal(await isWriteAllowed('alice', 'active'), false, 'an account with the client id of a member as its username');
});
