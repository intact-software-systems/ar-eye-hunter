import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';

import { computeCrdtMutation } from '@shared-server/rallar-system/crdt/mutation/compute-crdt-mutation.ts';
import { createCrdtMutationCommand, decodeCrdtMutationCommand } from '@shared-server/rallar-system/crdt/mutation/crdt-mutation-command-codec.ts';
import { toCrdtAuditOutbox } from '@shared-server/rallar-system/crdt/mutation/create-crdt-mutation-outbox.ts';
import { decodeCrdtMutationResult } from '@shared-server/rallar-system/crdt/mutation/decode-crdt-mutation-result.ts';
import { installRallarCrdtWsTopics } from '@shared-server/rallar-system/crdt/realtime/install-rallar-crdt-ws-topics.ts';
import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import {
    hashRallarCrdtJson,
    hashRallarCrdtUpdateEnvelope,
    RALLAR_CRDT_OPERATION_VERSION,
    RALLAR_CRDT_PROTOCOL_VERSION,
    toRallarCrdtDocumentKey,
    type RallarCrdtDocumentMetadata,
    type RallarCrdtDocumentRef,
    type RallarCrdtUpdateEnvelope
} from '@shared/crdt/mod.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { DEFAULT_RESOURCE_INBOX_RETRY_POLICY, retryAfterAttempt } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

const DOCUMENT: RallarCrdtDocumentRef = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    scope: 'principal',
    documentType: 'checklist',
    documentId: 'document-1',
    principalId: 'principal-1'
};

describe('CRDT persisted mutation contract invariants', () => {
    it('rejects extra fields on every command document reference', async () => {
        const command = await lifecycleCommand();
        const forged = rehash({
            ...command,
            document: { ...command.document, unexpected: true }
        });

        expect(() => decodeCrdtMutationCommand(forged)).toThrow(/document|fields|exact/i);
    });

    it('rejects non-authoritative lifecycle retention and quota set values', async () => {
        const command = await lifecycleCommand();
        const invalidRetention = rehash({
            ...command,
            retentionAction: {
                kind: 'set',
                value: { mode: 'retain', unexpected: true }
            }
        });
        const invalidQuota = rehash({
            ...command,
            quotaAction: {
                kind: 'set',
                value: { maxDocumentBytes: -1 }
            }
        });

        expect(() => decodeCrdtMutationCommand(invalidRetention)).toThrow(/retention/i);
        expect(() => decodeCrdtMutationCommand(invalidQuota)).toThrow(/quota/i);
    });

    it('rejects empty or duplicate lifecycle projection IDs', async () => {
        for (const projectionIds of [[''], ['projection-1', 'projection-1']]) {
            await expect(
                createCrdtMutationCommand({
                    ...lifecycleInput(),
                    projectionIdsAction: { kind: 'set', value: projectionIds }
                })
            ).rejects.toThrow(/projection/i);
        }
    });

    it('binds accepted nested results to the outer document, revision, and sequence', async () => {
        const command = await appendCommand();
        const computed = computeCrdtMutation({
            traceId: 'trace-crdt-persisted-contract-invariants',
            command,
            read: emptyRead(),
            serviceId: 'server-1'
        });
        expect(computed.outcome).toBe('write');
        const forged = {
            ...computed.result,
            documentKey: 'different-document-key',
            documentRevision: 99,
            appendSequence: 99
        };

        expect(() => decodeCrdtMutationResult(forged)).toThrow(/document|revision|sequence/i);
    });

    it('computes compact output deterministically from identical command and read data', async () => {
        const command = await createCrdtMutationCommand({
            operation: 'compact',
            commandId: 'compact-1',
            actor: actor(),
            capturedAtEpochMs: 2_000,
            expireAtEpochMs: 62_000,
            document: DOCUMENT,
            responseAudience: audience(),
            snapshotId: 'compact-1-snapshot',
            snapshot: null,
            reason: 'determinism'
        });
        const read = existingRead();

        expect(computeCrdtMutation({ traceId: 'trace-crdt-persisted-contract-invariants', command, read, serviceId: 'server-1' })).toEqual(
            computeCrdtMutation({ traceId: 'trace-crdt-persisted-contract-invariants', command, read, serviceId: 'server-1' })
        );
    });

    it('keeps audit work live through the complete 20-attempt retry horizon', () => {
        const capturedAtEpochMs = 1_000;
        const entry = toCrdtAuditOutbox({
            event: {
                kind: 'erase',
                atEpochMs: capturedAtEpochMs,
                documentKey: toRallarCrdtDocumentKey(DOCUMENT),
                principalId: 'principal-1',
                reason: 'privacy',
                metadata: { mode: 'destroy-document' }
            },
            command: {
                commandId: 'audit-1',
                capturedAtEpochMs,
                expireAtEpochMs: capturedAtEpochMs + 60_000,
                documentKey: toRallarCrdtDocumentKey(DOCUMENT)
            },
            serviceId: 'server-1',
            traceId: 'trace-crdt-persisted-contract-invariants'
        });
        let finalRetryAtEpochMs = capturedAtEpochMs;
        for (let attempt = 1; attempt < DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts; attempt += 1) {
            const decision = retryAfterAttempt(DEFAULT_RESOURCE_INBOX_RETRY_POLICY, attempt, 1);
            if (decision.status === 'retry') {
                finalRetryAtEpochMs += decision.delayMs;
            }
        }

        expect(Number(entry.audit.expiryTs.epochMilliseconds)).toBeGreaterThanOrEqual(finalRetryAtEpochMs + 60_000);
    });

    it('never configures update topics for live-only fanout without mutation ingress', () => {
        const socket = new JsonWebSocketServer();
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new InMemoryQueueBox(),
            socket: socket,
            name: 'server-1'
        });
        onTestFinished(() => service.dispose());
        const bridge = installRallarCrdtWsTopics(new RallarServerWsRouter(service, { grantedTopics: new WsGrantedTopicSet(), fastMessages: NO_FAST_MESSAGES }));

        expect(
            bridge.definitions
                .filter((definition) => definition.typeId === 'rallar.crdt.update.v1')
                .map(({ typeId, fanout }) => ({ typeId, fanout }))
        ).toEqual([
            { typeId: 'rallar.crdt.update.v1', fanout: 'none' },
            { typeId: 'rallar.crdt.update.v1', fanout: 'none' }
        ]);
    });
});

function actor() {
    return {
        actorId: 'actor-1',
        principalId: 'principal-1',
        sessionId: 'session-1',
        serverId: 'server-1'
    };
}

function audience() {
    return {
        kind: 'admin' as const,
        senderSessionId: 'session-1',
        topicId: 'crdt.admin',
        contextId: 'principal-1'
    };
}

function lifecycleInput() {
    return {
        operation: 'lifecycle' as const,
        commandId: 'lifecycle-1',
        actor: actor(),
        capturedAtEpochMs: 2_000,
        expireAtEpochMs: 62_000,
        document: DOCUMENT,
        responseAudience: audience(),
        lifecycle: 'active' as const,
        retentionAction: { kind: 'preserve' as const },
        quotaAction: { kind: 'preserve' as const },
        projectionIdsAction: { kind: 'preserve' as const }
    };
}

async function lifecycleCommand() {
    return await createCrdtMutationCommand(lifecycleInput());
}

async function appendCommand() {
    return await createCrdtMutationCommand({
        operation: 'append',
        commandId: 'append-1',
        actor: actor(),
        capturedAtEpochMs: 2_000,
        expireAtEpochMs: 62_000,
        document: DOCUMENT,
        responseAudience: { ...audience(), kind: 'principal' as const, topicId: 'crdt.app' },
        authorizationScope: 'principal',
        update: update()
    });
}

function update(): RallarCrdtUpdateEnvelope {
    return {
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        document: DOCUMENT,
        updateId: 'update-1',
        replicaId: 'replica-1',
        lamport: 1,
        parents: [],
        schemaVersion: 1,
        operationVersion: RALLAR_CRDT_OPERATION_VERSION,
        createdAtEpochMs: 1_000,
        payload: {
            kind: 'batch',
            operations: [
                {
                    kind: 'register.set',
                    path: ['title'],
                    policy: 'lww',
                    value: 'value'
                }
            ]
        }
    };
}

function emptyRead() {
    return {
        document: null,
        existingUpdate: null,
        existingAppend: null,
        records: [],
        snapshot: null,
        authorized: true,
        authorizationCode: 'allowed',
        publicationAuthority: { recipientScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }, admittedAudience: ['session-1'] },
        featureDecision: {
            allowed: true,
            code: 'allowed' as const,
            reason: 'enabled',
            rollout: 'production' as const,
            retryable: false
        },
        actorUpdatesInWindow: 0,
        storedSnapshotBytes: 0
    };
}

function existingRead() {
    return {
        ...emptyRead(),
        document: metadata()
    };
}

function metadata(): RallarCrdtDocumentMetadata {
    return {
        document: DOCUMENT,
        documentKey: toRallarCrdtDocumentKey(DOCUMENT),
        documentRevision: 1,
        lifecycle: 'active',
        createdAtEpochMs: 1_000,
        updatedAtEpochMs: 1_000,
        archivedAtEpochMs: null,
        destroyedAtEpochMs: null,
        lastAppendSequence: 0,
        updateCount: 0,
        snapshotCount: 0,
        storedUpdateBytes: 0,
        retention: null,
        quota: null,
        projectionIds: []
    };
}

/** Re-seals a forged command, so the decoder judges its fields rather than its stale hash. */
function rehash<Command extends { readonly commandHash: string; }>(command: Command): Command {
    const { commandHash: _commandHash, ...stable } = command;
    return { ...command, commandHash: hashRallarCrdtJson(encodeJsonWireValue(stable)) };
}
