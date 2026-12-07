import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { PSqlParameter, PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { AppCrdtInboxService, CRDT_APP_INBOX_TOPIC } from '@shared-server/rallar-system/crdt/inbox/app-crdt-inbox-service.ts';
import type { ReadCurrentCrdtMutationSession } from '@shared-server/rallar-system/crdt/inbox/create-authenticated-crdt-append.ts';
import { createCrdtWsMutationIngress } from '@shared-server/rallar-system/crdt/inbox/create-crdt-ws-mutation-ingress.ts';
import { createCrdtMutationService } from '@shared-server/rallar-system/crdt/mutation/create-crdt-mutation-service.ts';
import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    RALLAR_CRDT_OPERATION_VERSION,
    RALLAR_CRDT_PROTOCOL_VERSION,
    type RallarCrdtDocumentRef,
    type RallarCrdtUpdateEnvelope
} from '@shared/crdt/mod.ts';
import { toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import type { QueueBoxWrittenIfAbsent } from '@shared/queuebox/queue-box-types.ts';
import { resourceInboxRetryExpiryAtEpochMs } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../app-inbox/test-support/test-app-inbox-finished-retention.ts';

const DOCUMENT: RallarCrdtDocumentRef = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    scope: 'room',
    documentType: 'checklist',
    documentId: 'document-1',
    roomRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'group-1' }
};

describe('CRDT production AppInbox ingress', () => {
    it('propagates a durable AppInbox enqueue failure to WS ingress', async () => {
        const reader = new CapturingInboxReader(true);
        const service = appCrdt(reader);
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            await expect(
                service.createAndEnqueueAppend(
                    input({ updateEnvelope: update('update-1'), receivedAtEpochMs: 1_000 })
                )
            ).rejects.toThrow('injected durable enqueue failure');
        }
        finally {
            error.mockRestore();
        }
    });

    it('uses trusted ingress time, bounded expiry, and canonical queue identity', async () => {
        const reader = new CapturingInboxReader(false);
        const service = appCrdt(reader);
        const semantic = update('stable-update');
        const deliveryId = 'current-crdt-delivery-abcdefghijklmnopqrstuvwxyz-0123456789';

        await service.createAndEnqueueAppend(
            input({ updateEnvelope: semantic, receivedAtEpochMs: 1_000, deliveryId })
        );
        await vi.waitFor(() => expect(reader.messages).toHaveLength(1));

        const command = JSON.parse(reader.messages[0]!.payload.resource).data;
        expect(reader.messages[0]!.route).toEqual(toAppQueueKey({
            topicId: CRDT_APP_INBOX_TOPIC,
            resourceId: deliveryId,
            contextId: command.documentKey
        }));
        expect(reader.messages[0]!.route.resourceId).toHaveLength(36);
        expect(command.capturedAtEpochMs).toBe(1_000);
        expect(command.expireAtEpochMs).toBe(resourceInboxRetryExpiryAtEpochMs(1_000));
        expect(command.capturedAtEpochMs).not.toBe(semantic.createdAtEpochMs);
    });

    it(
        'gives reconnect delivery a new AppInbox identity while retaining ' + 'update replay identity',
        async () => {
            const reader = new CapturingInboxReader(false);
            const service = appCrdt(reader);
            const semantic = update('reconnect-update');

            await service.createAndEnqueueAppend(
                input({
                    updateEnvelope: semantic,
                    receivedAtEpochMs: 1_000,
                    sessionId: 'session-1',
                    deliveryId: 'delivery-1'
                })
            );
            await service.createAndEnqueueAppend(
                input({
                    updateEnvelope: semantic,
                    receivedAtEpochMs: 2_000,
                    sessionId: 'session-2',
                    deliveryId: 'delivery-2'
                })
            );
            await vi.waitFor(() => expect(reader.messages).toHaveLength(2));

            const commands = reader.messages.map((message) => JSON.parse(message.payload.resource).data);
            expect(commands[0].update.updateId).toBe(commands[1].update.updateId);
            expect(commands[0].commandId).toBe(commands[1].commandId);
            expect(commands[0].deliveryId).not.toBe(commands[1].deliveryId);
            expect(commands[0].actor.sessionId).not.toBe(commands[1].actor.sessionId);
        }
    );
});

describe('CRDT WS mutation ingress', () => {
    it('preserves the transport trace and admitted socket generation through the durable enqueue', async () => {
        const reader = new CapturingInboxReader(false);
        const ingress = createCrdtWsMutationIngress(appCrdt(reader, async ({ sessionId }) => ({
            clientId: 'client-1',
            username: 'client-1',
            sessionId
        })));
        const envelope = update('ws-update');
        const raw = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-1',
                route: newALRoute('room.crdt', 'group-1', envelope.updateId),
                scope: 'room',
                typeId: 'rallar.crdt.update.v1',
                resource: envelope,
                options: { groupRef: DOCUMENT.roomRef, traceId: 'trace-crdt-ws-update' }
            }
        );

        await ingress.enqueueUpdate({
            kind: 'update',
            envelope,
            raw,
            trusted: {
                senderId: 'session-1',
                sessionId: 'session-1',
                connectionGenerationId: 'admitted-socket',
                receivedAtEpochMs: 1_000,
                topicId: 'room.crdt',
                typeId: 'rallar.crdt.update.v1'
            }
        });

        await vi.waitFor(() => expect(reader.messages).toHaveLength(1));
        expect(reader.messages[0]!.id.traceId).toBe('trace-crdt-ws-update');
        expect(JSON.parse(reader.messages[0]!.payload.resource).data.actor.connectionGenerationId).toBe('admitted-socket');
    });
});

class CapturingInboxReader extends InboxQueueReader {
    readonly messages: ALMessage[] = [];

    private readonly fail: boolean;

    constructor(fail: boolean) {
        super(new InMemoryQueueBox(), { newLaneConcurrency: 1 });
        this.fail = fail;
    }

    override async writeIfAbsent(message: ALMessage): Promise<QueueBoxWrittenIfAbsent> {
        this.messages.push(structuredClone(message));
        if (this.fail) {
            throw new Error('injected durable enqueue failure');
        }
        return await super.writeIfAbsent(message);
    }
}

function appCrdt(
    inbox: InboxQueueReader,
    readCurrentSession: ReadCurrentCrdtMutationSession = () => Promise.reject(new Error('not read'))
): AppCrdtInboxService {
    const database = createUnusedDatabase();
    const repository = {
        readMutation: () => Promise.reject(new Error('not processed'))
    };
    return new AppCrdtInboxService(
        {
            inboxQueueReader: inbox,
            resourceInboxRepository: createPSqlResourceInboxRepository(database, () => new Date()).entries,
            resourceInboxResultsRepository: new ResourceInboxResultsRepository(database),
            database,
            mutationReader: createCrdtMutationService({
                repository,
                serviceId: 'server-1'
            }),
            readCurrentSession,
            wakeQueueEngine: () => undefined
        },
        { finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS, serviceId: 'server-1', timing: undefined, appInbox: {} }
    );
}

function createUnusedDatabase(): PSqlSql {
    function query<T>(_strings: TemplateStringsArray, ..._values: PSqlParameter[]): Promise<T>;
    function query(_values: readonly PSqlParameter[]): ReturnType<PSqlSql>;
    function query(): never {
        throw new Error('Unexpected SQL execution in ingress unit test');
    }
    return Object.assign(query, {
        begin: <T>(): Promise<T> => Promise.reject(new Error('Unexpected transaction in ingress unit test'))
    });
}

interface CrdtInboxInput {
    readonly updateEnvelope: RallarCrdtUpdateEnvelope;
    readonly receivedAtEpochMs: number;
    readonly sessionId?: string;
    readonly deliveryId?: string;
}

function input(input: CrdtInboxInput) {
    const {
        updateEnvelope,
        receivedAtEpochMs,
        sessionId = 'session-1',
        deliveryId = `delivery-${receivedAtEpochMs}`
    } = input;
    return {
        update: updateEnvelope,
        deliveryId,
        traceId: 'trace-crdt-app-inbox-ingress',
        actor: { actorId: 'client-1', principalId: 'client-1', sessionId, serverId: 'server-1' },
        responseAudience: {
            kind: 'room' as const,
            senderSessionId: sessionId,
            topicId: 'room.crdt',
            contextId: 'group-1'
        },
        capturedAtEpochMs: receivedAtEpochMs,
        expireAtEpochMs: receivedAtEpochMs + 60_000
    };
}

function update(updateId: string): RallarCrdtUpdateEnvelope {
    return {
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        document: DOCUMENT,
        updateId,
        replicaId: 'replica-1',
        lamport: 1,
        parents: [],
        schemaVersion: 1,
        operationVersion: RALLAR_CRDT_OPERATION_VERSION,
        createdAtEpochMs: 900,
        payload: {
            kind: 'batch',
            operations: [{ kind: 'register.set', path: ['title'], policy: 'lww', value: updateId }]
        }
    };
}
