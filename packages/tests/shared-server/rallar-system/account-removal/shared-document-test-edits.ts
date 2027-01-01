import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createCrdtMutationCommand } from '@shared-server/rallar-system/crdt/mutation/crdt-mutation-command-codec.ts';
import type {
    CrdtMutationActor,
    CrdtMutationResult,
    CreateCrdtMutationCommandInput
} from '@shared-server/rallar-system/crdt/mutation/crdt-mutation-contracts.ts';
import { createCrdtMutationService } from '@shared-server/rallar-system/crdt/mutation/create-crdt-mutation-service.ts';
import {
    PSqlCrdtMutationRepository,
    writePSqlCrdtMutation
} from '@shared-server/rallar-system/crdt/persistence/psql-crdt-mutation-repository.ts';
import {
    RALLAR_CRDT_OPERATION_VERSION,
    RALLAR_CRDT_PROTOCOL_VERSION,
    toRallarCrdtDocumentKey,
    type RallarCrdtDocumentRef
} from '@shared/crdt/mod.ts';

export const UPDATES_PER_MINUTE = 3;
const SCOPE = { applicationId: 'app', workspaceId: 'main' };

export const SHARED_DOCUMENT: RallarCrdtDocumentRef = {
    ...SCOPE,
    scope: 'room',
    documentType: 'drawing',
    documentId: 'shared',
    roomRef: { ...SCOPE, groupId: 'room' }
};

export const PLAYER: CrdtMutationActor = toActor('client-player', 'Player');
export const FRIEND: CrdtMutationActor = toActor('client-friend', 'Friend');

export interface StoredEditAuthor {
    readonly actor_id: string;
    readonly principal_id: string;
}

/** Edits of one shared document through the real CRDT mutation, for a sender who may write. */
export function createSharedDocument(database: PSqlSql) {
    const service = createCrdtMutationService({
        repository: new PSqlCrdtMutationRepository({
            sql: database,
            authorize: async ({ actor }) => ({
                allowed: true,
                code: 'allowed',
                publicationAuthority: { recipientScope: SCOPE, admittedAudience: [actor.sessionId] }
            })
        }, {
            policies: [{
                documentType: 'drawing',
                rollout: 'production',
                quota: { maxUpdatesPerMinutePerActor: UPDATES_PER_MINUTE }
            }]
        }),
        serviceId: 'server'
    });
    const apply = async (input: CreateCrdtMutationCommandInput): Promise<CrdtMutationResult> => {
        const command = await createCrdtMutationCommand(input);
        const computed = service.compute({ command, read: await service.read(command), traceId: 'edit-trace' });
        return await database.begin(async (transaction) => await writePSqlCrdtMutation(transaction, computed));
    };
    return {
        edit: async (actor: CrdtMutationActor, updateId: string, capturedAtEpochMs: number) => await apply(toAppend(actor, updateId, capturedAtEpochMs)),
        compact: async (capturedAtEpochMs: number) => await apply(toCompaction(capturedAtEpochMs))
    };
}

/** Edits without content, for a removal that reads only who made them. */
export async function seedEdits(
    database: PSqlSql,
    { actorId, principalId }: Pick<CrdtMutationActor, 'actorId' | 'principalId'>,
    { documentId, count }: { readonly documentId: string; readonly count: number; }
): Promise<void> {
    const document = { ...SHARED_DOCUMENT, documentId };
    const key = toRallarCrdtDocumentKey(document);
    await database`
        insert into crdt_documents (document_key, application_id, document_scope, document_type, document_id, document_ref)
        values (${key}, 'app', 'room', 'drawing', ${documentId}, ${JSON.stringify(document)})`;
    await database`
        insert into crdt_updates (document_key, append_sequence, update_id, update_envelope, accepted_update_hash, actor_id,
                                  principal_id, session_id, server_id, authorization_scope)
        select ${key}, sequence, 'update-' || sequence, '{}', 'hash', ${actorId}::text, ${principalId}::text, 'session',
               'server', 'room'
        from generate_series(1, ${count}::int) sequence`;
}

export async function readEditAuthors(database: PSqlSql): Promise<readonly StoredEditAuthor[]> {
    return await database<readonly StoredEditAuthor[]>`
        select distinct actor_id, principal_id from crdt_updates order by actor_id`;
}

function toActor(actorId: string, principalId: string): CrdtMutationActor {
    return { actorId, principalId, sessionId: `${actorId}-session`, serverId: 'server' };
}

function toAppend(
    actor: CrdtMutationActor,
    updateId: string,
    capturedAtEpochMs: number
): CreateCrdtMutationCommandInput {
    return {
        operation: 'append',
        commandId: `${updateId}-${actor.actorId}-${capturedAtEpochMs}`,
        actor,
        capturedAtEpochMs,
        expireAtEpochMs: capturedAtEpochMs + 60_000,
        document: SHARED_DOCUMENT,
        authorizationScope: 'room',
        responseAudience: {
            kind: 'room',
            senderSessionId: actor.sessionId,
            topicId: 'room.crdt',
            contextId: 'room'
        },
        update: {
            protocolVersion: RALLAR_CRDT_PROTOCOL_VERSION,
            document: SHARED_DOCUMENT,
            updateId,
            replicaId: 'replica',
            lamport: 1,
            parents: [],
            schemaVersion: 1,
            operationVersion: RALLAR_CRDT_OPERATION_VERSION,
            createdAtEpochMs: 1,
            payload: {
                kind: 'batch',
                operations: [{ kind: 'register.set', path: ['title'], policy: 'lww', value: updateId }]
            }
        }
    };
}

function toCompaction(capturedAtEpochMs: number): CreateCrdtMutationCommandInput {
    return {
        operation: 'compact',
        commandId: `compact-${capturedAtEpochMs}`,
        actor: toActor('operator', 'operator'),
        capturedAtEpochMs,
        expireAtEpochMs: capturedAtEpochMs + 60_000,
        document: SHARED_DOCUMENT,
        responseAudience: {
            kind: 'admin',
            senderSessionId: 'operator-session',
            topicId: 'crdt.admin',
            contextId: 'room'
        },
        snapshotId: `snapshot-${capturedAtEpochMs}`,
        snapshot: null,
        reason: 'test'
    };
}
