import assert from 'node:assert/strict';
import { test } from 'bun:test';
import type { RallarCrdtDocumentRef } from '@shared/crdt/mod.ts';
import { createCrdtMutationCommand } from '@shared-server/rallar-system/crdt/mutation/crdt-mutation-command-codec.ts';
import { createCrdtMutationService } from '@shared-server/rallar-system/crdt/mutation/create-crdt-mutation-service.ts';
import { PSqlCrdtMutationRepository, writePSqlCrdtMutation } from '@shared-server/rallar-system/crdt/persistence/psql-crdt-mutation-repository.ts';
import { roomDocumentAppendGuard } from '../../../src/crdt/room-document-append-guard.ts';
import { withPGliteSql } from '../../db/pglite-auth-test-harness.ts';
import { authorizeTestCrdtCommand, update } from '../crdt-api-test-fixtures.ts';

test('replacing the director epoch or client generation between authorization and append rolls back the document and outbox', async () => {
    await withPGliteSql(async database => {
        const now = Date.now();
        const deadline = now + 60_000;
        const roomRef = { applicationId: 'conference', workspaceId: 'default', groupId: 'meeting' };
        const document: RallarCrdtDocumentRef = { applicationId: roomRef.applicationId, workspaceId: roomRef.workspaceId, roomRef, scope: 'room', documentType: 'minutes', documentId: '1' };
        const actor = { actorId: 'owner', principalId: 'owner', sessionId: 'session', serverId: 'api' };
        const appendGuard = roomDocumentAppendGuard({ directorWrite: true, group: { ...roomRef, ownerPrincipalId: 'owner', status: 'active',
            temporaryPlayerRoom: true, metadata: { roomDocumentGeneration: 1, rallarDirector: { epoch: 1 }, rallarDirectorSuccession: {
                revision: 1, reconnectWindowMs: 0, deputyWindowMs: 0, deputyPrincipalId: null, loss: null,
                spectatorDirectorEpoch: null, directorLeaseExpiresAtEpochMs: deadline - 1000
            } }, expiresAtEpochMs: deadline },
        member: { principalId: 'owner', role: 'owner', status: 'active' }, session: { ...actor, generationId: 'presence', connectionGenerationId: 'old',
            status: 'active', expiresAtEpochMs: deadline }, clientInstanceId: 'device', clientExpiresAtEpochMs: deadline });
        assert.equal(appendGuard.validUntilEpochMs, deadline - 1000);
        const slots: { namespace: string; key: string; fields: object }[] = JSON.parse(appendGuard.slotsJson);
        for (const slot of slots) {
            await database`insert into runtime_state_store (store_namespace, store_key, store_value, expire_at_ts)
                values (${slot.namespace}, ${slot.key}, ${JSON.stringify(slot.fields)}, '9999-12-31')`;
        }
        const repository = new PSqlCrdtMutationRepository({ sql: database,
            authorize: async command => ({ ...await authorizeTestCrdtCommand(command), appendGuard }) },
        { policies: [{ documentType: 'minutes', rollout: 'production', scope: 'room', roomGuestAccess: 'director' }] });
        const service = createCrdtMutationService({ repository, serviceId: 'api' });
        const command = await createCrdtMutationCommand({ operation: 'append', document, actor,
            commandId: 'change', capturedAtEpochMs: now, expireAtEpochMs: deadline, authorizationScope: 'room',
            responseAudience: { kind: 'room', topicId: 'room.crdt', senderSessionId: 'session', contextId: 'meeting' },
            update: { ...update('edit', now), document, expectedDirectorEpoch: 1 } });
        const read = await service.read(command);
        const computed = service.compute({ command, read, traceId: 'edit' });
        assert.equal(computed.outcome, 'write');
        await database`update runtime_state_store set store_value = jsonb_set(store_value::jsonb, '{generationId}', '"new"')::text
            where store_namespace = 'client-state:sessions'`;
        await assert.rejects(database.begin(transaction => writePSqlCrdtMutation(transaction, computed)));
        assert.equal((await service.read(command)).document, null);
        const [rollback] = await database<{ updates: number; outbox: number }[]>`
            select (select count(*) from crdt_updates)::integer as updates,
                (select count(*) from resource_inbox where ri_type_id = 'WS_OUTBOX')::integer as outbox`;
        assert.deepEqual(rollback, { updates: 0, outbox: 0 });
        await database`update runtime_state_store set store_value = jsonb_set(store_value::jsonb, '{generationId}', '"old"')::text
            where store_namespace = 'client-state:sessions'`;
        await database`update runtime_state_store set store_value = jsonb_set(store_value::jsonb, '{metadata,rallarDirector,epoch}', '2')::text
            where store_namespace = 'group-state:groups'`;
        await assert.rejects(database.begin(transaction => writePSqlCrdtMutation(transaction, computed)));
        assert.equal((await service.read(command)).document, null);
        await database`update runtime_state_store set store_value = jsonb_set(store_value::jsonb, '{metadata,rallarDirector,epoch}', '1')::text
            where store_namespace = 'group-state:groups'`;
        await database.begin(transaction => writePSqlCrdtMutation(transaction, computed));
        const replay = await service.read(command);
        assert.equal(replay.document?.lastAppendSequence, 1);
        assert.equal(service.compute({ command, read: replay, traceId: 'again' }).outcome, 'replay');
    });
});
