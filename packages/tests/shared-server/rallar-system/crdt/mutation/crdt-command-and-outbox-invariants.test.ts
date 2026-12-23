import { describe, expect, it, onTestFinished } from 'vitest';

import { createCrdtMutationCommand } from '@shared-server/rallar-system/crdt/mutation/crdt-mutation-command-codec.ts';
import {
    type CrdtAppendCommand,
    type CrdtMutationCommand,
    type CrdtMutationComputed,
    type CrdtMutationRead
} from '@shared-server/rallar-system/crdt/mutation/crdt-mutation-contracts.ts';
import { createCrdtMutationService } from '@shared-server/rallar-system/crdt/mutation/create-crdt-mutation-service.ts';
import { decodeWsOutboxProvenance } from '@shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    RALLAR_CRDT_OPERATION_VERSION,
    RALLAR_CRDT_PROTOCOL_VERSION,
    toRallarCrdtDocumentKey,
    type RallarCrdtDocumentMetadata,
    type RallarCrdtDocumentRef,
    type RallarCrdtJsonValue,
    type RallarCrdtSnapshotEnvelope,
    type RallarCrdtUpdateEnvelope
} from '@shared/crdt/mod.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

const DOCUMENT: RallarCrdtDocumentRef = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    scope: 'room',
    documentType: 'checklist',
    documentId: 'document-1',
    roomRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'group-1' }
};

describe('CRDT command and outbox invariants', () => {
    it('writes a browser-compatible append response and fans out only accepted updates', async () => {
        const command = await appendCommand(update('update-1'));
        const accepted = compute(command, read());
        const acceptedWire = outboxPayload(accepted, 'reply');

        expect(accepted.outboxWrites).toHaveLength(2);
        expect(acceptedWire.results).toEqual([
            {
                status: 'accepted',
                update: command.update,
                append: accepted.append,
                document: accepted.document
            }
        ]);

        const replay = compute(
            command,
            read({
                document: accepted.document,
                existingUpdate: command.update,
                existingAppend: accepted.append
            })
        );
        expect(replay.outboxWrites).toHaveLength(1);
        expect(outboxPayload(replay, 'reply').results[0]).toMatchObject({
            status: 'duplicate',
            update: command.update,
            append: accepted.append,
            document: accepted.document
        });

        const denied = compute(command, read({ authorized: false }));
        expect(denied.outboxWrites).toHaveLength(0);
        expect(toAppendResult(denied)).toMatchObject({
            status: 'rejected',
            update: command.update,
            code: 'authorization-denied',
            retryable: false
        });
    });

    it('answers an edit its sender may not make, to the sending session only and without the document', async () => {
        const command = await appendCommand(update('update-1'));
        const document = metadata({ updateCount: 7, lastAppendSequence: 7 });
        const refuse = (existing: RallarCrdtDocumentMetadata | null) =>
            compute(
                command,
                read({ document: existing, authorized: false, authorizationCode: 'authorization-scope-denied', publicationAuthority: null })
            );

        const refused = refuse(document);

        expect(refused.outboxWrites).toHaveLength(1);
        expect(outboxMessage(refused, 'reply').targets).toEqual({ mode: 'unicast', toPeerId: 'session-1' });
        expect(outboxPayload(refused, 'reply').results).toEqual([{
            status: 'rejected',
            update: command.update,
            code: 'authorization-denied',
            reason: 'Current authority does not permit this CRDT append.',
            retryable: false
        }]);
        expect(outboxMessage(refuse(null), 'reply')).toEqual(outboxMessage(refused, 'reply'));
    });

    it.each(['authentication-missing', 'authentication-expired', 'authorization-forbidden'])(
        'answers nobody when the command proves no session of its sender: %s',
        async (authorizationCode) => {
            const command = await appendCommand(update('update-1'));

            const refused = compute(command, read({ authorized: false, authorizationCode, publicationAuthority: null }));

            expect(refused.outboxWrites).toEqual([]);
        }
    );

    it('refuses for good an edit whose body names another account, its undo and redo included', async () => {
        const base = update('update-1');
        const reversal = (actorId: string) => ({ actorId, targetOperationGroupId: 'group', targetUpdateIds: ['update-0'] });
        const answer = async (changed: Partial<RallarCrdtUpdateEnvelope>) => {
            const computed = compute(await appendCommand({ ...base, ...changed }), read());
            const [result] = outboxPayload(computed, 'reply').results;
            return { status: result.status, code: result.code, retryable: result.retryable, sent: computed.outboxWrites.length };
        };
        const accepted = { status: 'accepted', code: undefined, retryable: undefined, sent: 2 };
        const refused = { status: 'rejected', code: 'invalid-update', retryable: false, sent: 1 };

        expect(await answer({})).toEqual(accepted);
        expect(await answer({ actorId: 'actor-1' })).toEqual(accepted);
        expect(await answer({ payload: { ...base.payload, undo: reversal('actor-1') } })).toEqual(accepted);
        expect(await answer({ payload: { ...base.payload, redo: reversal('actor-1') } })).toEqual(accepted);
        expect(await answer({ actorId: 'actor-2' })).toEqual(refused);
        expect(await answer({ payload: { ...base.payload, undo: reversal('actor-2') } })).toEqual(refused);
        expect(await answer({ payload: { ...base.payload, redo: reversal('actor-2') } })).toEqual(refused);
    });

    it('answers a stored edit that names another account as the duplicate it is', async () => {
        const command = await appendCommand({ ...update('update-1'), actorId: 'actor-2' });
        const accepted = compute(await appendCommand(update('update-1')), read());

        const replay = compute(command, read({ document: accepted.document, existingUpdate: command.update, existingAppend: accepted.append }));

        expect(outboxPayload(replay, 'reply').results[0].status).toBe('duplicate');
    });

    it.each([
        { recipientScope: { applicationId: 'app-1', workspaceId: 'workspace-2' }, admittedAudience: ['session-1'] },
        { recipientScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }, admittedAudience: ['session-2'] }
    ])('publishes nothing under an authority for another scope or without the sender: %j', async (publicationAuthority) => {
        const command = await appendCommand(update('update-1'));

        expect(() => compute(command, read({ publicationAuthority }))).toThrow(
            'CRDT publication authority differs from the authorized document or actor session'
        );
    });

    it('fans a principal document out to its principal, whose client id differs from the actor\'s username', async () => {
        const document: RallarCrdtDocumentRef = {
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            scope: 'principal',
            documentType: 'checklist',
            documentId: 'document-1',
            principalId: 'client-1'
        };
        const command = await createCrdtMutationCommand({
            operation: 'append',
            commandId: 'principal-update',
            actor: { actorId: 'client-1', principalId: 'alice', sessionId: 'session-1', serverId: 'server-1' },
            capturedAtEpochMs: Date.now(),
            expireAtEpochMs: Date.now() + 60_000,
            document,
            responseAudience: { kind: 'principal', senderSessionId: 'session-1', topicId: 'app.crdt', contextId: 'client-1' },
            update: { ...update('principal-update'), document },
            authorizationScope: 'principal'
        });

        const accepted = compute(command, read());

        expect(outboxMessage(accepted, 'reply').targets).toEqual({ mode: 'unicast', toPeerId: 'session-1' });
        expect(outboxMessage(accepted, 'fanout').targets).toEqual({
            mode: 'broadcast',
            scope: 'principal',
            principalRef: { applicationId: 'app-1', workspaceId: 'workspace-1', principalId: 'client-1' },
            exceptPeerIds: ['session-1']
        });

        const secondDevice = createBrowserInbox('session-2');
        const message = outboxMessage(accepted, 'fanout');
        await secondDevice.service.acceptIncomingMessage(message);
        await expect.poll(() => secondDevice.delivered).toEqual([message]);
    });

    it('names the admitted connections in a personal document\'s reply and fan-out proofs', async () => {
        const { roomRef: _roomRef, ...common } = DOCUMENT;
        const document: RallarCrdtDocumentRef = { ...common, scope: 'principal', principalId: 'client-1' };
        const admittedConnections = {
            'session-1': { generationId: 'generation-1', generationVersion: 5 },
            'session-2': { generationId: 'generation-2', generationVersion: 6 }
        };
        const command = await appendCommand({ ...update('personal'), document });
        const accepted = compute(
            command,
            read({
                publicationAuthority: {
                    recipientScope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
                    admittedAudience: ['session-1', 'session-2'],
                    admittedConnections
                }
            })
        );

        expect(accepted.outboxWrites.map(({ provenance }) => {
            const proof = decodeWsOutboxProvenance(JSON.parse(provenance!.value));
            return [proof.target.kind, proof.admittedConnections];
        })).toEqual(expect.arrayContaining([
            ['scoped-unicast', { 'session-1': admittedConnections['session-1'] }],
            ['scoped-principal-broadcast', admittedConnections]
        ]));
    });

    it('names no connection in the answer to a refused edit, whose read holds no authority', async () => {
        const command = await appendCommand(update('update-1'));

        const refused = compute(
            command,
            read({ authorized: false, authorizationCode: 'authorization-scope-denied', publicationAuthority: null })
        );

        expect(refused.outboxWrites.map(({ provenance }) => {
            const proof = decodeWsOutboxProvenance(JSON.parse(provenance!.value));
            return [proof.target.kind, proof.admittedConnections];
        })).toEqual([['scoped-unicast', undefined]]);
    });

    it('rejects unknown fields in incoming update and generated WS payloads', async () => {
        const invalidUpdate = update('unknown');
        Reflect.set(invalidUpdate, 'unexpected', true);
        await expect(appendCommand(invalidUpdate)).rejects.toThrow(/update|field/i);
        const accepted = compute(await appendCommand(update('wire')), read());
        const wire = outboxMessage(accepted, 'reply');
        expect(Object.keys(wire).sort()).toEqual(['audit', 'constraints', 'id', 'payload', 'route', 'targets'].sort());
        expect(Object.keys(wire.payload).sort()).toEqual(['contentType', 'resource', 'typeId'].sort());
    });

    it('includes snapshot bytes and actor rate facts in append policy', async () => {
        const command = await appendCommand(update('quota'));
        const current = metadata({
            quota: { maxDocumentBytes: 1_000, maxUpdatesPerMinutePerActor: 1 },
            storedUpdateBytes: 100
        });
        const snapshot = snapshotFor(DOCUMENT, 'snapshot-large', 'x'.repeat(2_000));
        const computed = compute(
            command,
            read({
                document: current,
                snapshot,
                actorUpdatesInWindow: 1,
                storedSnapshotBytes: 2_000
            })
        );
        expect(computed).toMatchObject({ outcome: 'rejected', code: 'quota-exceeded' });
    });

    it('rejects a compact snapshot for a different physical document', async () => {
        const other = { ...DOCUMENT, documentId: 'other-document' };
        await expect(
            createCrdtMutationCommand({
                ...adminBase('compact'),
                operation: 'compact',
                snapshotId: 'wrong-snapshot',
                snapshot: snapshotFor(other, 'wrong-snapshot', {}),
                reason: 'compact'
            })
        ).rejects.toThrow(/snapshot.*document/i);
    });

    it('preserves exact compact, lifecycle, rebuild, and erase results', async () => {
        const current = metadata({ lastAppendSequence: 7, updateCount: 1 });
        const compact = compute(
            await createCrdtMutationCommand({
                ...adminBase('compact'),
                operation: 'compact',
                snapshotId: 'compact-snapshot',
                snapshot: null,
                reason: 'compact'
            }),
            read({ document: current })
        );
        expect(compact.result).toMatchObject({
            operation: 'compact',
            status: 'accepted',
            appendSequence: 7,
            snapshot: expect.objectContaining({ document: DOCUMENT })
        });

        const lifecycle = compute(
            await createCrdtMutationCommand({
                ...adminBase('lifecycle'),
                operation: 'lifecycle',
                lifecycle: 'archived',
                retentionAction: { kind: 'preserve' },
                quotaAction: { kind: 'preserve' },
                projectionIdsAction: { kind: 'preserve' }
            }),
            read({ document: current })
        );
        expect(lifecycle.result).toMatchObject({ metadata: { lifecycle: 'archived' } });

        const rebuild = compute(
            await createCrdtMutationCommand({
                ...adminBase('rebuild'),
                operation: 'rebuild-projection',
                projectionId: 'search'
            }),
            read({ document: current })
        );
        expect(rebuild.result).toMatchObject({ integrity: { valid: true } });

        const erase = compute(
            await createCrdtMutationCommand({
                ...adminBase('erase'),
                operation: 'erase',
                mode: 'destroy-document',
                reason: 'privacy'
            }),
            read({ document: current })
        );
        expect(erase.result).toMatchObject({
            request: { document: DOCUMENT, mode: 'destroy-document', reason: 'privacy' },
            auditEvent: { kind: 'erase' },
            metadata: { lifecycle: 'destroyed' }
        });
    });
});

function compute(command: CrdtMutationCommand, state: CrdtMutationRead): CrdtMutationComputed {
    const repository = { readMutation: () => Promise.resolve(state) };
    const service = createCrdtMutationService({
        repository,
        serviceId: 'server-1'
    });
    const computed = service.compute({ traceId: 'trace-crdt-command-and-outbox-invariants', command, read: state });
    expect(service.validate({ traceId: 'trace-crdt-command-and-outbox-invariants', command, read: state, computed })).toEqual([]);
    return computed;
}

function read(overrides: Partial<CrdtMutationRead> = {}): CrdtMutationRead {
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
            code: 'allowed',
            reason: 'test',
            rollout: 'production',
            retryable: false
        },
        actorUpdatesInWindow: 0,
        storedSnapshotBytes: 0,
        ...overrides
    };
}

async function appendCommand(input: RallarCrdtUpdateEnvelope): Promise<CrdtAppendCommand> {
    const command = await createCrdtMutationCommand({
        operation: 'append',
        commandId: input.updateId,
        actor: {
            actorId: 'actor-1',
            principalId: 'client-1',
            sessionId: 'session-1',
            serverId: 'server-1'
        },
        capturedAtEpochMs: 1_000,
        expireAtEpochMs: 61_000,
        document: input.document,
        responseAudience: input.document.scope === 'principal'
            ? { kind: 'principal', senderSessionId: 'session-1', topicId: 'principal.crdt', contextId: 'client-1' }
            : { kind: 'room', senderSessionId: 'session-1', topicId: 'room.crdt', contextId: 'group-1' },
        update: input,
        authorizationScope: input.document.scope === 'principal' ? 'principal' : 'room'
    });
    if (command.operation !== 'append') {
        throw new TypeError(`Expected an append command, got ${command.operation}`);
    }
    return command;
}

function toAppendResult(computed: CrdtMutationComputed) {
    const { result } = computed;
    if (result.operation !== 'append') {
        throw new TypeError(`Expected an append result, got ${result.operation}`);
    }
    return result.appendResult;
}

function adminBase(commandId: string) {
    return {
        commandId,
        actor: {
            actorId: 'admin',
            principalId: 'admin',
            sessionId: 'admin-session',
            serverId: 'server-1'
        },
        capturedAtEpochMs: 1_000,
        expireAtEpochMs: 61_000,
        document: DOCUMENT,
        responseAudience: {
            kind: 'admin' as const,
            senderSessionId: 'admin-session',
            topicId: 'crdt.admin',
            contextId: 'document-1'
        }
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

function snapshotFor(
    document: RallarCrdtDocumentRef,
    snapshotId: string,
    value: RallarCrdtJsonValue
): RallarCrdtSnapshotEnvelope<RallarCrdtJsonValue> {
    return {
        protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
        document,
        snapshotId,
        schemaVersion: 1,
        createdAtEpochMs: 950,
        maxLamport: 0,
        includedUpdateIds: [],
        value,
        metadata: { updateCount: 0 }
    };
}

function metadata(overrides: Partial<RallarCrdtDocumentMetadata> = {}): RallarCrdtDocumentMetadata {
    return {
        document: DOCUMENT,
        documentKey: toRallarCrdtDocumentKey(DOCUMENT),
        documentRevision: 1,
        lifecycle: 'active',
        createdAtEpochMs: 500,
        updatedAtEpochMs: 500,
        archivedAtEpochMs: null,
        destroyedAtEpochMs: null,
        lastAppendSequence: 0,
        updateCount: 0,
        snapshotCount: 0,
        storedUpdateBytes: 0,
        retention: null,
        quota: null,
        projectionIds: [],
        ...overrides
    };
}

function outboxMessage(computed: CrdtMutationComputed, effect: string) {
    const entry = computed.outboxWrites
        .map((write) => write.entry)
        .find((candidate) => candidate.key.resourceId.endsWith(`:${effect}`));
    if (!entry) {
        throw new Error(`Missing ${effect} outbox entry`);
    }
    return JSON.parse(entry.resource);
}

/** The page's own transport client, which drops what its session is not a recipient of. */
function createBrowserInbox(sessionId: string): { readonly service: WsQueueBoxClientService; readonly delivered: ALMessage[]; } {
    const delivered: ALMessage[] = [];
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        outbox: new InMemoryQueueBox(),
        socket: new JsonWebSocketClient('ws://configured-server', createPassThroughTransportFaultPort()),
        sessionId,
        serverPeerId: 'server-1',
        readAuthenticatedPrincipalId: () => 'client-1'
    });
    service.onAnyInboxMessageDo('observer', {
        onMessage: (message) => {
            delivered.push(message);
            return Promise.resolve();
        }
    });
    onTestFinished(() => service.close());
    return { service, delivered };
}

function outboxPayload(computed: CrdtMutationComputed, effect: string) {
    return JSON.parse(outboxMessage(computed, effect).payload.resource);
}
