import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { InMemoryRallarCrdtLogRepository } from '@shared-server/rallar-system/crdt/persistence/in-memory-crdt-log-repository.ts';
import { installRallarCrdtWsTopics } from '@shared-server/rallar-system/crdt/realtime/install-rallar-crdt-ws-topics.ts';
import type { RallarCrdtServerAcceptedEnvelope } from '@shared-server/rallar-system/crdt/realtime/rallar-crdt-server-contracts.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import {
    AL_CONTROL_NACK_TYPE_ID,
    ConnectionContext,
    createDefaultWsQueueBoxServerService,
    InMemoryQueueBox,
    JsonWebSocketServer,
    newALBroadcastMessage,
    newALRoute,
    RALLAR_CRDT_APP_TOPIC_ID,
    RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID,
    RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID,
    RALLAR_CRDT_OPERATION_VERSION,
    RALLAR_CRDT_PROTOCOL_VERSION,
    RALLAR_CRDT_ROOM_TOPIC_ID,
    RALLAR_CRDT_SYNC_REQUEST_TYPE_ID,
    RALLAR_CRDT_SYNC_RESPONSE_TYPE_ID,
    RALLAR_CRDT_UPDATE_TYPE_ID,
    type ALMessage,
    type EncodedJsonWebSocketMessage,
    type RallarCrdtCatchUpResponseEnvelope,
    type RallarCrdtDocumentRef,
    type RallarCrdtOperationBatch,
    type RallarCrdtUpdateEnvelope,
    type WsServerTargetResolver
} from '@shared/mod.ts';
import { decodeSentALMessage } from '../../../../shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { attachTestWebSocket } from '../../../../shared/websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../../../shared/websocket/test-web-socket.ts';
import { createRecordingLiveWsPublication } from '../../websocket/router/recording-live-ws-publication.ts';

const roomRef = {
    applicationId: 'rallar-test',
    workspaceId: 'main',
    groupId: 'room-1'
};

const roomDocumentRef: RallarCrdtDocumentRef = {
    applicationId: 'rallar-test',
    workspaceId: 'main',
    scope: 'room',
    documentType: 'checklist',
    documentId: 'room-1',
    roomRef
};

const appDocumentRef: RallarCrdtDocumentRef = {
    applicationId: 'rallar-test',
    workspaceId: 'main',
    scope: 'app',
    documentType: 'checklist',
    documentId: 'app-doc'
};

const principalDocumentRef: RallarCrdtDocumentRef = {
    applicationId: 'rallar-test',
    workspaceId: 'main',
    scope: 'principal',
    documentType: 'checklist',
    documentId: 'principal-doc',
    principalId: 'principal-1'
};

describe('installRallarCrdtWsTopics', () => {
    it('replies in authenticated scope when the app document omits workspace', async () => {
        const { router, socket } = createRouter();
        installRallarCrdtWsTopics(router, {
            allowAppDocuments: true,
            logRepository: new InMemoryRallarCrdtLogRepository({ now: () => 2_000, serverId: 'server-1' })
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute(RALLAR_CRDT_APP_TOPIC_ID, 'rallar-test', 'catch-up-scope'),
                scope: 'all',
                typeId: RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID,
                resource: {
                    protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
                    document: { applicationId: 'rallar-test', scope: 'app', documentType: 'checklist', documentId: 'app-doc' },
                    requestId: 'catch-up-scope',
                    replicaId: 'replica',
                    createdAtEpochMs: 3_000,
                    afterSequence: 0,
                    maxUpdateCount: 10,
                    includeSnapshot: false
                }
            }
        );
        await router.route(message, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'rallar-test', workspaceId: 'main' }
        });
        expect(socket.sent.filter((entry) => entry.data.payload.typeId === RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID))
            .toMatchObject([{ connectionId: 'conn-1', data: { targets: { mode: 'unicast', toPeerId: 'peer-1' } } }]);
    });
    it('accepts room CRDT updates only through durable mutation ingress', async () => {
        const accepted = vi.fn();
        const enqueueUpdate = vi.fn().mockResolvedValue(undefined);
        const { router, socket, outbox } = createRouter({
            authorizeRoomMessage: () => true
        });
        installRallarCrdtWsTopics(router, {
            allowedDocumentTypes: ['checklist'],
            onAcceptedEnvelope: accepted,
            mutationIngress: { enqueueUpdate }
        });
        const update = createUpdateEnvelope();
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute(RALLAR_CRDT_ROOM_TOPIC_ID, 'room-1', update.updateId),
                scope: 'room',
                typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
                resource: update,
                options: {
                    groupRef: roomRef
                }
            }
        );

        await router.route(message);

        expect(accepted).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'update',
                envelope: update,
                trusted: expect.objectContaining({
                    senderId: 'peer-1',
                    sessionId: 'peer-1',
                    topicId: RALLAR_CRDT_ROOM_TOPIC_ID,
                    typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
                    roomId: 'room-1',
                    roomRef
                })
            })
        );
        expect(enqueueUpdate).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'update',
                envelope: update
            })
        );
        expect(socket.sent).toEqual([]);
        expect(await outbox.getAllKeys()).toEqual([]);
    });

    it('rejects schema-invalid room updates before fanout', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const { router, socket } = createRouter({
                authorizeRoomMessage: () => true
            });
            installRallarCrdtWsTopics(router, {
                allowedDocumentTypes: ['checklist']
            });
            const update = createUpdateEnvelope({
                operationVersion: 99
            });
            const message = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'peer-1',
                    route: newALRoute(RALLAR_CRDT_ROOM_TOPIC_ID, 'room-1', update.updateId),
                    scope: 'room',
                    typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
                    resource: update,
                    options: {
                        groupRef: roomRef
                    }
                }
            );

            await router.route(message);

            expect(socket.sent).toHaveLength(1);
            expect(socket.sent[0].connectionId).toBe('conn-1');
            expect(socket.sent[0].data.payload.typeId).toBe(AL_CONTROL_NACK_TYPE_ID);
        }
        finally {
            warn.mockRestore();
        }
    });

    it('rejects unauthorized room CRDT updates through the existing room authorizer', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const { router, socket } = createRouter({
                authorizeRoomMessage: () => false
            });
            installRallarCrdtWsTopics(router);
            const update = createUpdateEnvelope();
            const message = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'peer-1',
                    route: newALRoute(RALLAR_CRDT_ROOM_TOPIC_ID, 'room-1', update.updateId),
                    scope: 'room',
                    typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
                    resource: update,
                    options: {
                        groupRef: roomRef
                    }
                }
            );

            await router.route(message);

            expect(socket.sent).toHaveLength(1);
            expect(socket.sent[0].connectionId).toBe('conn-1');
            expect(socket.sent[0].data.payload.typeId).toBe(AL_CONTROL_NACK_TYPE_ID);
        }
        finally {
            warn.mockRestore();
        }
    });

    it('rejects policy-disabled live room updates before fanout', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const { router, socket } = createRouter({
                authorizeRoomMessage: () => true
            });
            installRallarCrdtWsTopics(router, {
                policies: [
                    {
                        documentType: 'checklist',
                        rollout: 'durable-beta',
                        flags: {
                            ws: false
                        }
                    }
                ]
            });
            const update = createUpdateEnvelope();
            const message = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'peer-1',
                    route: newALRoute(RALLAR_CRDT_ROOM_TOPIC_ID, 'room-1', update.updateId),
                    scope: 'room',
                    typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
                    resource: update,
                    options: {
                        groupRef: roomRef
                    }
                }
            );

            await router.route(message);

            expect(socket.sent).toHaveLength(1);
            expect(socket.sent[0].connectionId).toBe('conn-1');
            expect(socket.sent[0].data.payload.typeId).toBe(AL_CONTROL_NACK_TYPE_ID);
        }
        finally {
            warn.mockRestore();
        }
    });

    it('rejects unsupported principal live fanout even when app CRDT ' + 'documents are enabled', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const { router, socket } = createRouter();
            installRallarCrdtWsTopics(router, {
                allowAppDocuments: true
            });
            const update = createUpdateEnvelope({
                document: {
                    applicationId: 'rallar-test',
                    workspaceId: 'main',
                    scope: 'principal',
                    documentType: 'checklist',
                    documentId: 'principal-doc',
                    principalId: 'principal-1'
                }
            });
            const message = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'peer-1',
                    route: newALRoute(RALLAR_CRDT_APP_TOPIC_ID, 'rallar-test', update.updateId),
                    scope: 'all',
                    typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
                    resource: update
                }
            );

            await router.route(message);

            expect(socket.sent).toHaveLength(1);
            expect(socket.sent[0].connectionId).toBe('conn-1');
            expect(socket.sent[0].data.payload.typeId).toBe(AL_CONTROL_NACK_TYPE_ID);
        }
        finally {
            warn.mockRestore();
        }
    });

    it('rejects oversized CRDT updates', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const { router, socket } = createRouter({
                authorizeRoomMessage: () => true
            });
            installRallarCrdtWsTopics(router, {
                maxUpdateBytes: 96
            });
            const update = createUpdateEnvelope();
            const message = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'peer-1',
                    route: newALRoute(RALLAR_CRDT_ROOM_TOPIC_ID, 'room-1', update.updateId),
                    scope: 'room',
                    typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
                    resource: update,
                    options: {
                        groupRef: roomRef
                    }
                }
            );

            await router.route(message);

            expect(socket.sent).toHaveLength(1);
            expect(socket.sent[0].connectionId).toBe('conn-1');
            expect(socket.sent[0].data.payload.typeId).toBe(AL_CONTROL_NACK_TYPE_ID);
        }
        finally {
            warn.mockRestore();
        }
    });

    it('rejects Buffer-shaped raw binary payloads inside CRDT operations', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const { router, socket } = createRouter({
                authorizeRoomMessage: () => true
            });
            installRallarCrdtWsTopics(router);
            const update = createUpdateEnvelope({
                payload: {
                    kind: 'batch',
                    operations: [
                        {
                            kind: 'map.set',
                            path: ['files'],
                            key: 'raw',
                            value: {
                                type: 'Buffer',
                                data: [1, 2, 3]
                            }
                        }
                    ]
                }
            });
            const message = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'peer-1',
                    route: newALRoute(RALLAR_CRDT_ROOM_TOPIC_ID, 'room-1', update.updateId),
                    scope: 'room',
                    typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
                    resource: update,
                    options: {
                        groupRef: roomRef
                    }
                }
            );

            await router.route(message);

            expect(socket.sent).toHaveLength(1);
            expect(socket.sent[0].connectionId).toBe('conn-1');
            expect(socket.sent[0].data.payload.typeId).toBe(AL_CONTROL_NACK_TYPE_ID);
        }
        finally {
            warn.mockRestore();
        }
    });

    it('hands accepted updates to durable mutation ingress without direct append ' + 'or fanout', async () => {
        const { router, socket } = createRouter({
            authorizeRoomMessage: () => true
        });
        const logRepository = new InMemoryRallarCrdtLogRepository({
            now: () => 2_000,
            serverId: 'server-1'
        });
        const accepted: Extract<RallarCrdtServerAcceptedEnvelope, { kind: 'update'; }>[] = [];
        installRallarCrdtWsTopics(router, {
            logRepository,
            mutationIngress: {
                enqueueUpdate: (entry) => {
                    accepted.push(entry);
                    return Promise.resolve();
                }
            }
        });
        const update = createUpdateEnvelope();
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute(RALLAR_CRDT_ROOM_TOPIC_ID, 'room-1', update.updateId),
                scope: 'room',
                typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
                resource: update,
                options: {
                    groupRef: roomRef
                }
            }
        );

        await router.route(message);

        expect(accepted).toHaveLength(1);
        expect(accepted[0]).toMatchObject({ kind: 'update', envelope: update });
        expect(socket.sent).toHaveLength(0);
        expect((await logRepository.readDocumentMetadata(roomDocumentRef))?.updateCount).toBeUndefined();
    });

    it('responds to durable WS catch-up requests from the append log, up to the count it asks for, under the request\'s trace', async () => {
        const { router, socket } = createRouter({
            authorizeRoomMessage: () => true
        });
        const logRepository = new InMemoryRallarCrdtLogRepository({
            now: () => 2_000,
            serverId: 'server-1'
        });
        for (const lamport of [1, 2, 3]) {
            await logRepository.append({
                update: createUpdateEnvelope({ updateId: `update-${lamport}`, lamport }),
                trusted: {
                    actorId: 'peer-1',
                    principalId: 'peer-1',
                    sessionId: 'session-1',
                    serverId: 'server-1',
                    authorizationScope: 'room'
                }
            });
        }
        installRallarCrdtWsTopics(router, {
            logRepository
        });
        const request = {
            protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
            document: roomDocumentRef,
            requestId: 'catch-up-1',
            replicaId: 'replica-late',
            createdAtEpochMs: 3_000,
            afterSequence: 1,
            maxUpdateCount: 1,
            includeSnapshot: true
        };
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute(RALLAR_CRDT_ROOM_TOPIC_ID, 'room-1', request.requestId),
                scope: 'room',
                typeId: RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID,
                resource: request,
                options: {
                    groupRef: roomRef,
                    traceId: 'trace-crdt-catch-up-request'
                }
            }
        );

        await router.route(message, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'rallar-test', workspaceId: 'main' }
        });

        const responseMessage = socket.sent.find((entry) => entry.data.payload.typeId === RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID);
        expect(responseMessage?.connectionId).toBe('conn-1');
        expect(responseMessage?.data.id.traceId).toBe('trace-crdt-catch-up-request');
        const response = JSON.parse(responseMessage?.data.payload.resource ?? '{}') as RallarCrdtCatchUpResponseEnvelope;
        expect(response.requestId).toBe('catch-up-1');
        expect(response.page.records.map((record) => record.update.updateId)).toEqual(['update-2']);
        expect(response.page).toMatchObject({ firstSequence: 2, lastSequence: 2, nextCursor: 'seq:2', hasMore: true });
    });

    it.each([{ size: 'below the notice limit', title: 'Inspect north entrance' }, { size: 'of 8,000 bytes or more', title: 'x'.repeat(9_000) }])(
        'writes a durable catch-up response $size to its requester\'s connection here and publishes no notice on a server with a live publication',
        async ({ title }) => {
            const { responses, notices, routeDecisions } = await requestDurableCatchUp({ title });

            expect(responses.map((entry) => entry.connectionId)).toEqual([REQUESTER_SESSION_ID]);
            expect(routeDecisions).toEqual([REQUESTER_SESSION_ID]);
            expect(notices).toEqual([]);
        }
    );

    it('reads at most 100 updates for one durable catch-up request, and says that more follow', async () => {
        const { responses, readCounts } = await requestDurableCatchUp({ title: 'x', updateCount: 101, maxUpdateCount: 101 });

        const { page } = JSON.parse(responses[0].data.payload.resource) as RallarCrdtCatchUpResponseEnvelope;
        expect(readCounts).toEqual([100]);
        expect(page.hasMore).toBe(true);
    });

    it('hands principal updates to durable mutation ingress without live fanout', async () => {
        const { router, socket } = createRouter();
        const logRepository = new InMemoryRallarCrdtLogRepository({
            now: () => 2_000,
            serverId: 'server-1'
        });
        const accepted: Extract<RallarCrdtServerAcceptedEnvelope, { kind: 'update'; }>[] = [];
        installRallarCrdtWsTopics(router, {
            allowPrincipalDocuments: true,
            logRepository,
            mutationIngress: {
                enqueueUpdate: (entry) => {
                    accepted.push(entry);
                    return Promise.resolve();
                }
            }
        });
        const update = createUpdateEnvelope({
            document: principalDocumentRef
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute(RALLAR_CRDT_APP_TOPIC_ID, 'rallar-test', update.updateId),
                scope: 'all',
                typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
                resource: update
            }
        );

        await router.route(message);

        expect(accepted).toHaveLength(1);
        expect(accepted[0]).toMatchObject({ kind: 'update', envelope: update });
        expect(socket.sent).toHaveLength(0);
        expect((await logRepository.readDocumentMetadata(principalDocumentRef))?.updateCount).toBeUndefined();
    });

    it.each([RALLAR_CRDT_SYNC_REQUEST_TYPE_ID, RALLAR_CRDT_SYNC_RESPONSE_TYPE_ID, RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID])(
        'relays a %s frame of a principal document to the other sessions of its principal and of an app document to the application',
        async (typeId) => {
            const recording = createRecordingLiveWsPublication();
            const { router } = createRouter({
                livePublication: {
                    ...recording.livePublication,
                    readPrincipalSessionIds: (ref) => Promise.resolve([`${ref.principalId}-session`, 'peer-1'])
                }
            });
            installRallarCrdtWsTopics(router, {
                allowPrincipalDocuments: true,
                allowAppDocuments: true,
                mutationIngress: { enqueueUpdate: () => Promise.resolve() },
                authorizeDocument: () => true,
                readSenderPrincipalId: () => Promise.resolve('principal-1')
            });

            await router.route(createPeerFrame(typeId, principalDocumentRef), PEER_SOURCE);
            await router.route(createPeerFrame(typeId, appDocumentRef), PEER_SOURCE);

            expect(recording.notices.map((notice) => 'audience' in notice && notice.audience)).toEqual([
                {
                    mode: 'principal',
                    principalRef: { applicationId: 'rallar-test', workspaceId: 'main', principalId: 'principal-1' },
                    recipientSessionIds: ['principal-1-session']
                },
                { mode: 'broad', targetMode: 'world' }
            ]);
        }
    );

    it('relays no peer frame of a principal document whose principal is not the sender, whatever authorizeDocument answers', async () => {
        const recording = createRecordingLiveWsPublication();
        const { router, socket } = createRouter({
            livePublication: { ...recording.livePublication, readPrincipalSessionIds: () => Promise.resolve(['any-session']) }
        });
        installRallarCrdtWsTopics(router, {
            allowPrincipalDocuments: true,
            mutationIngress: { enqueueUpdate: () => Promise.resolve() },
            authorizeDocument: () => true,
            readSenderPrincipalId: () => Promise.resolve('principal-2')
        });

        await router.route(createPeerFrame(RALLAR_CRDT_SYNC_REQUEST_TYPE_ID, principalDocumentRef), PEER_SOURCE);

        expect(socket.sent.map((sent) => JSON.parse(sent.data.payload.resource))).toMatchObject([{ reason: 'unauthorized' }]);
        expect(recording.notices).toEqual([]);
    });

    it('refuses a peer frame of a principal document when no document authorization is configured', async () => {
        const recording = createRecordingLiveWsPublication();
        const { router } = createRouter({ livePublication: recording.livePublication });
        installRallarCrdtWsTopics(router, {
            allowPrincipalDocuments: true,
            mutationIngress: { enqueueUpdate: () => Promise.resolve() }
        });

        await router.route(createPeerFrame(RALLAR_CRDT_SYNC_REQUEST_TYPE_ID, principalDocumentRef), PEER_SOURCE);

        expect(recording.notices).toEqual([]);
    });

    it('does not run lifecycle rejection or fanout before AppInbox processing', async () => {
        const { router, socket } = createRouter({
            authorizeRoomMessage: () => true
        });
        const logRepository = new InMemoryRallarCrdtLogRepository({
            now: () => 2_000
        });
        await logRepository.updateDocumentLifecycle({
            document: roomDocumentRef,
            lifecycle: 'archived',
            changedAtEpochMs: 1_500
        });
        const accepted: Extract<RallarCrdtServerAcceptedEnvelope, { kind: 'update'; }>[] = [];
        installRallarCrdtWsTopics(router, {
            logRepository,
            mutationIngress: {
                enqueueUpdate: (entry) => {
                    accepted.push(entry);
                    return Promise.resolve();
                }
            }
        });
        const update = createUpdateEnvelope();
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute(RALLAR_CRDT_ROOM_TOPIC_ID, 'room-1', update.updateId),
                scope: 'room',
                typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
                resource: update,
                options: {
                    groupRef: roomRef
                }
            }
        );

        await router.route(message);

        expect(accepted).toHaveLength(1);
        expect(socket.sent).toHaveLength(0);
    });
});

const PEER_SOURCE = {
    kind: 'ws-client' as const,
    peerId: 'peer-1',
    authenticatedScope: { applicationId: 'rallar-test', workspaceId: 'main' }
};

const PEER_FRAME_FIELDS: Readonly<Record<string, object>> = {
    [RALLAR_CRDT_SYNC_REQUEST_TYPE_ID]: { replicaId: 'replica-a', knownUpdateIds: [] },
    [RALLAR_CRDT_SYNC_RESPONSE_TYPE_ID]: { replicaId: 'replica-a', responseId: 'response-1', updates: [] },
    [RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID]: {}
};

function createPeerFrame(typeId: string, document: RallarCrdtDocumentRef): ALMessage {
    const resource = {
        ...PEER_FRAME_FIELDS[typeId],
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        document,
        requestId: 'request-1',
        createdAtEpochMs: 1_000,
        ...(typeId === RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID ? { page: { document, records: [], hasMore: false } } : {})
    };
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'peer-1',
        route: newALRoute(RALLAR_CRDT_APP_TOPIC_ID, 'rallar-test', 'request-1'),
        scope: 'world',
        typeId,
        resource
    });
}

/** A session's id is its connection's id, as on api-v1; a live publication's local write resolves it no other way. */
const REQUESTER_SESSION_ID = 'conn-1';

/**
 * `updateCount` stored updates whose title is `title`, then the requester's durable catch-up request for them on a live publication
 * whose session route holds the requester's connection here.
 */
async function requestDurableCatchUp(
    { title, updateCount = 1, maxUpdateCount = 10 }: Readonly<{ title: string; updateCount?: number; maxUpdateCount?: number; }>
) {
    const recording = createRecordingLiveWsPublication();
    const routeDecisions: (string | undefined)[] = [];
    const { router, socket } = createRouter({
        authorizeRoomMessage: () => true,
        livePublication: {
            ...recording.livePublication,
            decideDelivery: (connection) => {
                routeDecisions.push(connection?.id);
                return 'write';
            }
        }
    });
    const logRepository = new InMemoryRallarCrdtLogRepository({ now: () => 2_000, serverId: 'server-1' });
    for (let lamport = 1; lamport <= updateCount; lamport += 1) {
        await logRepository.append({
            update: createUpdateEnvelope({
                updateId: `update-${lamport}`,
                lamport,
                payload: { kind: 'batch', operations: [{ kind: 'register.set', path: ['title'], policy: 'lww', value: title }] }
            }),
            trusted: { actorId: 'peer-1', principalId: 'peer-1', sessionId: 'session-1', serverId: 'server-1', authorizationScope: 'room' }
        });
    }
    const readCounts: number[] = [];
    installRallarCrdtWsTopics(router, {
        logRepository: {
            listAfter: async (input) => {
                const page = await logRepository.listAfter(input);
                readCounts.push(page.records.length);
                return page;
            },
            readSnapshot: (document) => logRepository.readSnapshot(document)
        }
    });
    const request = {
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        document: roomDocumentRef,
        requestId: 'catch-up-1',
        replicaId: 'replica-late',
        createdAtEpochMs: 3_000,
        afterSequence: 0,
        maxUpdateCount,
        includeSnapshot: false
    };

    await router.route(
        newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: REQUESTER_SESSION_ID,
            route: newALRoute(RALLAR_CRDT_ROOM_TOPIC_ID, 'room-1', request.requestId),
            scope: 'room',
            typeId: RALLAR_CRDT_CATCH_UP_REQUEST_TYPE_ID,
            resource: request,
            options: { groupRef: roomRef }
        }),
        { kind: 'ws-client', peerId: REQUESTER_SESSION_ID, authenticatedScope: { applicationId: 'rallar-test', workspaceId: 'main' } }
    );

    return {
        responses: socket.sent.filter((entry) => entry.data.payload.typeId === RALLAR_CRDT_CATCH_UP_RESPONSE_TYPE_ID),
        readCounts,
        notices: recording.notices,
        routeDecisions
    };
}

function createRouter(options?: Omit<ConstructorParameters<typeof RallarServerWsRouter>[1], 'grantedTopics' | 'fastMessages'>) {
    const socket = new RecordingJsonWebSocketServer();
    const native = new TestWebSocket('ws://crdt-peer');
    native.open();
    attachTestWebSocket(socket, new ConnectionContext({ id: 'conn-1', socket: native }));
    const outbox = new InMemoryQueueBox(new Map());
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: outbox,
        socket: socket,
        name: 'server-1',
        targetResolver: createTargetResolver(),
        readAuthenticatedConnectionScope: () => ({
            scope: { applicationId: 'rallar-test', workspaceId: 'main' },
            expiresAtEpochMs: Date.now() + 30_000
        })
    });
    onTestFinished(() => service.dispose());
    const router = new RallarServerWsRouter(service, { grantedTopics: new WsGrantedTopicSet(), fastMessages: NO_FAST_MESSAGES, ...options });

    return {
        router,
        service,
        socket,
        outbox
    };
}

class RecordingJsonWebSocketServer extends JsonWebSocketServer {
    readonly sent: Array<{ connectionId: string; data: ALMessage; }> = [];

    override sendEncoded(connectionId: string, encoded: EncodedJsonWebSocketMessage): void {
        this.sent.push({
            connectionId,
            data: decodeSentALMessage(encoded.text)
        });
    }
}

function createTargetResolver(): WsServerTargetResolver {
    const connectionIdByPeerId: Record<string, string> = {
        'peer-1': 'conn-1',
        'peer-2': 'conn-2',
        'peer-3': 'conn-3'
    };

    const toRecipients = () =>
        Object.entries(connectionIdByPeerId).map(([peerId, connectionId]) => ({
            peerId,
            connectionId
        }));

    return {
        requiresFrozenAudience: () => false,
        resolvePeerRecipients: (peerId: string) => {
            const connectionId = connectionIdByPeerId[peerId];
            return connectionId
                ? [
                    {
                        peerId,
                        connectionId
                    }
                ]
                : [];
        },
        resolveGroupRecipients: () => toRecipients(),
        resolveBroadcastRecipients: () => toRecipients()
    };
}

function createUpdateEnvelope(overrides: Partial<RallarCrdtUpdateEnvelope> = {}): RallarCrdtUpdateEnvelope {
    return {
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        document: roomDocumentRef,
        updateId: 'update-1',
        replicaId: 'replica-a',
        actorId: 'claimed-actor',
        sessionId: 'claimed-session',
        lamport: 1,
        parents: [],
        schemaVersion: 1,
        operationVersion: RALLAR_CRDT_OPERATION_VERSION,
        createdAtEpochMs: 1_000,
        payload: createOperationBatch(),
        ...overrides
    };
}

function createOperationBatch(): RallarCrdtOperationBatch {
    return {
        kind: 'batch',
        operations: [
            {
                kind: 'register.set',
                path: ['title'],
                policy: 'lww',
                value: 'Inspect north entrance'
            }
        ]
    };
}
