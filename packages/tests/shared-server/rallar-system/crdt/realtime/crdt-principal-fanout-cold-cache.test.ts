import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';

import { ClientStateRepository } from '@shared-server/rallar-system/client-state/persistence/client-state-repository.ts';
import { createClientStateSnapshotReadThroughCache } from '@shared-server/rallar-system/client-state/snapshot/client-state-snapshot-read-through-cache.ts';
import { createWsServerTargetResolver } from '@shared-server/rallar-system/websocket/targets/create-ws-server-target-resolver.ts';
import { createTestClientStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { newALRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    type AuditStamp,
    type ClientInstance,
    type ClientPrincipal,
    type ClientSession,
    type ClientSnapshot
} from '@shared/api/client-types.ts';
import { DEFAULT_STATE_WORKSPACE_ID } from '@shared/api/state-types.ts';
import {
    RALLAR_CRDT_OPERATION_VERSION,
    RALLAR_CRDT_PROTOCOL_VERSION,
    RALLAR_CRDT_UPDATE_TYPE_ID,
    type RallarCrdtDocumentRef,
    type RallarCrdtUpdateEnvelope
} from '@shared/crdt/mod.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/mod.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';

import { findCurrentClientSnapshot } from '../../../../../../apps/api-v1/src/crdt/create-api-crdt-document-authorizer.ts';
import { configureTestCacheRepositories } from '../../../../configure-test-cache-repositories.ts';
import { attachTestWebSocket } from '../../../../shared/websocket/attach-test-web-socket.ts';
import { FakeRuntimeStateRepository } from '../../../runtime-state/test-support/fake-runtime-state-repository.ts';

const NOW = Date.now();

describe('CRDT principal fanout from a cold cache', () => {
    it('fails closed while cold, then reaches all current sessions of the principal', async () => {
        configureTestCacheRepositories();
        const repository = createTestClientStateRepository(new FakeRuntimeStateRepository());
        const snapshot = clientSnapshot();
        const scope = { applicationId: snapshot.principal.applicationId, workspaceId: snapshot.principal.workspaceId };
        await putSnapshot(repository, snapshot);
        const cache = createClientStateSnapshotReadThroughCache({
            clientsRepository: repository,
            now: () => NOW
        });
        const sockets = new Map<string, string[]>();
        const webSocketServer = new JsonWebSocketServer();
        for (const id of ['alice', 'session-a', 'session-b']) {
            const sent: string[] = [];
            sockets.set(id, sent);
            attachTestWebSocket(
                webSocketServer,
                new ConnectionContext({
                    id,
                    socket: new RecordingWebSocket(sent),
                    generationId: snapshot.activeSessions.find((session) => session.sessionId === id)?.generationId
                })
            );
        }
        const queue = new InMemoryQueueBox();
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: queue,
            socket: webSocketServer,
            name: 'server-1',
            readAuthenticatedConnectionScope: (connection) => {
                const session = snapshot.activeSessions.find((candidate) =>
                    candidate.sessionId === connection.id && candidate.generationId === connection.generationId
                );
                return session && webSocketServer.connections.get(connection.id) === connection
                    ? {
                        principalId: session.principalId,
                        scope: { applicationId: session.applicationId, workspaceId: session.workspaceId },
                        expiresAtEpochMs: session.expiresAtEpochMs
                    }
                    : undefined;
            },
            targetResolver: createWsServerTargetResolver(webSocketServer, {
                grantedTopics: new WsGrantedTopicSet(),
                findClientSnapshotByRef: (ref) => findCurrentClientSnapshot(cache, ref),
                now: () => NOW
            })
        });
        onTestFinished(() => service.dispose());
        const message = principalMessage();

        expect(service.sendToTargetsWithResult({ message, sentPositions: null, recipientScope: scope, recipientPrincipalId: 'alice' }).sentCount).toBe(0);
        expect(sockets.get('alice')).toEqual([]);

        await cache.findOrLoadByRef({
            applicationId: 'app-1',
            workspaceId: DEFAULT_STATE_WORKSPACE_ID,
            principalId: 'alice'
        });

        expect(service.sendToTargetsWithResult({ message, sentPositions: null, recipientScope: scope, recipientPrincipalId: 'alice' }).recipients).toEqual([
            { peerId: 'session-a', connectionId: 'session-a' },
            { peerId: 'session-b', connectionId: 'session-b' }
        ]);
        expect(sockets.get('alice')).toEqual([]);
        expect(sockets.get('session-a')).toHaveLength(1);
        expect(sockets.get('session-b')).toHaveLength(1);

        const replacementSends: string[] = [];
        attachTestWebSocket(webSocketServer, new ConnectionContext({ id: 'session-a', socket: new RecordingWebSocket(replacementSends) }));
        expect(service.sendToTargetsWithResult({ message, sentPositions: null, recipientScope: scope, recipientPrincipalId: 'alice' }).recipients).toEqual([
            { peerId: 'session-b', connectionId: 'session-b' }
        ]);
        expect(replacementSends).toEqual([]);
    });
});

function principalMessage(): ALMessage {
    const document: RallarCrdtDocumentRef = {
        applicationId: 'app-1',
        scope: 'principal',
        documentType: 'checklist',
        documentId: 'principal-document',
        principalId: 'alice'
    };
    const update: RallarCrdtUpdateEnvelope = {
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        document,
        updateId: 'update-1',
        replicaId: 'replica-1',
        lamport: 1,
        parents: [],
        schemaVersion: 1,
        operationVersion: RALLAR_CRDT_OPERATION_VERSION,
        createdAtEpochMs: 1,
        payload: {
            kind: 'batch',
            operations: [
                {
                    kind: 'register.set',
                    path: ['title'],
                    policy: 'lww',
                    value: 'current'
                }
            ]
        }
    };
    const unicast = newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'server-1',
            route: newALRoute('rallar.crdt.app', 'app-1', update.updateId),
            toPeerId: 'alice',
            typeId: RALLAR_CRDT_UPDATE_TYPE_ID,
            resource: update
        }
    );
    return {
        ...unicast,
        targets: {
            mode: 'broadcast',
            scope: 'principal',
            principalRef: { applicationId: 'app-1', workspaceId: DEFAULT_STATE_WORKSPACE_ID, principalId: 'alice' }
        }
    };
}

async function putSnapshot(repository: ClientStateRepository, snapshot: ClientSnapshot): Promise<void> {
    await repository.insertPrincipal(snapshot.principal);
    for (const instance of snapshot.instances) {
        await repository.insertInstance(instance);
    }
    for (const session of snapshot.activeSessions) {
        await repository.insertSession(session);
    }
}

function clientSnapshot(): ClientSnapshot {
    const principal: ClientPrincipal = createAlicePrincipal();
    const instance: ClientInstance = {
        applicationId: principal.applicationId,
        workspaceId: principal.workspaceId,
        principalId: principal.principalId,
        clientInstanceId: 'instance-1',
        status: 'active',
        revoked: null,
        platform: 'web',
        deviceLabel: null,
        appVersion: null,
        userAgent: null,
        capabilities: [],
        registered: audit(),
        updated: audit()
    };
    const toSession = (sessionId: string): ClientSession => ({
        applicationId: principal.applicationId,
        workspaceId: principal.workspaceId,
        principalId: principal.principalId,
        clientInstanceId: instance.clientInstanceId,
        sessionId,
        generationId: `${sessionId}-generation`,
        generationVersion: 1,
        status: 'active',
        presenceState: 'online',
        transport: 'ws',
        connectionId: sessionId,
        authenticatedAtEpochMs: 1,
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: NOW,
        expiresAtEpochMs: NOW + 60_000,
        disconnectedAtEpochMs: null,
        disconnectReason: null
    });
    return {
        stateRevision: 1,
        principal,
        instances: [instance],
        activeSessions: [toSession('session-a'), toSession('session-b')],
        isOnline: true,
        activeSessionCount: 2,
        lastSeenAtEpochMs: NOW
    };
}

class RecordingWebSocket extends EventTarget implements WebSocket {
    readonly CONNECTING = WebSocket.CONNECTING;
    readonly OPEN = WebSocket.OPEN;
    readonly CLOSING = WebSocket.CLOSING;
    readonly CLOSED = WebSocket.CLOSED;
    readonly binaryType: BinaryType = 'blob';
    readonly bufferedAmount = 0;
    readonly extensions = '';
    readonly protocol = '';
    readonly url = 'ws://recording-test-socket';
    readonly readyState = WebSocket.OPEN;
    onclose = null;
    onerror = null;
    onmessage = null;
    onopen = null;

    private readonly sent: string[];

    constructor(sent: string[]) {
        super();
        this.sent = sent;
    }

    send(data: string): number {
        this.sent.push(data);
        return data.length;
    }

    close(): void {}
}

function audit(): AuditStamp {
    return {
        atEpochMs: 1,
        actor: { kind: 'service', serviceId: 'test' },
        reason: null,
        traceId: null,
        requestId: null
    };
}
function createAlicePrincipal(): ClientPrincipal {
    return {
        applicationId: 'app-1',
        workspaceId: DEFAULT_STATE_WORKSPACE_ID,
        principalId: 'alice',
        username: 'alice',
        displayName: 'Alice',
        avatarUrl: null,
        authProvider: null,
        externalSubjectId: null,
        roles: [],
        metadata: {},
        status: 'active',
        disabled: null,
        deleted: null,
        snapshotVersion: 1,
        profileVersion: 1,
        presenceVersion: 1,
        created: audit(),
        updated: audit(),
        lastSeenAtEpochMs: NOW
    };
}
