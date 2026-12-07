import { test } from 'bun:test';
import assert from 'node:assert/strict';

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
                        status: 'active',
                        expiresAtEpochMs: NOW + 1_000
                    },
                    {
                        sessionId: 'session-1',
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
            admittedAudience: ['old-session', 'session-1']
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

test('current room document authority confines guest reads, mutations and publication to the bound generation and live leases', async () => {
    const roomRef = { applicationId: 'conference', workspaceId: 'default', groupId: 'workshop' };
    const document = { ...roomRef, roomRef, scope: 'room' as const, documentId: '3', documentType: 'minutes' };
    const group = { ...roomRef, temporaryPlayerRoom: true as const, status: 'active' as const, ownerPrincipalId: 'owner', metadata: { roomDocumentGeneration: 3, rallarDirector: { version: 1, mode: 'appointed-spa', principalId: 'alice', sessionId: 'alice', epoch: 2, appointedAtEpochMs: NOW, heartbeatTtlMs: 5_000 } } };
    const members = [
        { principalId: 'owner', status: 'active' as const, role: 'owner' as const },
        ...['alice', 'expired'].map(principalId => ({ principalId, status: 'active' as const, role: 'member' as const,
            guestLease: { admittedAtEpochMs: 0, expiresAtEpochMs: principalId === 'alice' ? NOW + 1 : NOW } }))
    ];
    let activeGeneration = 'current';
    const dependencies = { policies: [
        { documentType: 'minutes', scope: 'room', rollout: 'production', roomGuestAccess: 'owner' },
        { documentType: 'agenda', scope: 'room', rollout: 'production', roomGuestAccess: 'director' },
        { documentType: 'notes', scope: 'room', rollout: 'production', roomGuestAccess: 'contributor' }
    ] as const, readGroupSnapshot: async () => ({ group, members, activeSessions: members.map(member => ({
        principalId: member.principalId, sessionId: member.principalId, status: 'active' as const, expiresAtEpochMs: NOW + 100, connectionGenerationId: 'current'
    })) }), readClientSnapshot: async (ref: { principalId: string }) => ({
        principal: { ...roomRef, ...ref, status: 'active' as const }, activeSessions: [{ sessionId: ref.principalId,
            generationId: activeGeneration, clientInstanceId: 'instance', expiresAtEpochMs: NOW + 100, status: 'active' as const }]
    }), nowEpochMs: () => NOW };
    const authorizeRead = createApiCrdtDocumentAccessAuthorizer(dependencies);
    const reader = { actorPrincipalId: 'alice', sessionId: 'alice' };
    assert.deepEqual((await authorizeRead({ ...reader, document })).publicationAuthority?.admittedAudience, ['alice', 'owner']);
    for (const other of [{ ...document, documentType: 'checklist' }, { ...document, documentId: '2' },
        { ...document, roomRef: { ...roomRef, workspaceId: 'remote' } }]) {
        assert.equal((await authorizeRead({ ...reader, document: other })).allowed, false);
    }
    assert.equal((await authorizeRead({ actorPrincipalId: 'expired', sessionId: 'expired', document })).allowed, false);
    const command = await appendCommand({ now: NOW, commandId: 'edit', updateId: 'edit' });
    if (command.operation !== 'append') throw new Error('Expected an append');
    const append = command;
    const authorize = createApiCrdtDocumentAuthorizer(dependencies);
    async function permitted(principalId: string, target = document, expectedDirectorEpoch?: number) {
        return (await authorize({ ...append, document: target, update: { ...append.update, document: target, expectedDirectorEpoch }, actor: { ...append.actor, principalId, sessionId: principalId, connectionGenerationId: 'current' },
            responseAudience: { ...append.responseAudience, contextId: 'workshop', senderSessionId: principalId } },
            { clientId: principalId, username: principalId, sessionId: principalId, expiresAtEpochMs: NOW + 10 })).allowed;
    }
    const notes = { ...document, documentType: 'notes', documentId: '[3,"alice"]' };
    assert.equal(await permitted('alice'), false);
    assert.equal(await permitted('owner'), true);
    assert.equal(await permitted('alice', notes), true);
    assert.equal(await permitted('owner', notes), false);
    assert.equal((await authorizeRead({ actorPrincipalId: 'owner', sessionId: 'owner', document: notes })).allowed, true);
    const agenda = { ...document, documentType: 'agenda' };
    assert.equal((await authorizeRead({ actorPrincipalId: 'owner', sessionId: 'owner', document: agenda })).allowed, true);
    assert.equal(await permitted('owner', agenda, 2), false);
    assert.equal(await permitted('alice', agenda), false);
    assert.equal(await permitted('alice', agenda, 2), true);
    group.metadata.rallarDirector.epoch = 3;
    assert.equal(await permitted('alice', agenda, 2), false);
    assert.equal(await permitted('alice', agenda, 3), true);
    activeGeneration = 'replacement';
    assert.equal(await permitted('alice', agenda, 3), false);
    assert.equal(await permitted('alice', notes), false);
    assert.equal((await authorizeRead({ ...reader, document })).allowed, false);
});
