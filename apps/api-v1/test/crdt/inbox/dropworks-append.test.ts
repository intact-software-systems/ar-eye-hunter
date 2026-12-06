import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { dropworksAppendPolicy } from '../../../src/crdt/dropworks-append-policy.ts';
import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { createCrdtMutationCommand } from '@shared-server/rallar-system/crdt/mutation/crdt-mutation-command-codec.ts';
import { createCrdtMutationService } from '@shared-server/rallar-system/crdt/mutation/create-crdt-mutation-service.ts';
import { PSqlCrdtMutationRepository, writePSqlCrdtMutation } from '@shared-server/rallar-system/crdt/persistence/psql-crdt-mutation-repository.ts';
import { readClosedDrawing } from '../../../src/crdt/read-closed-drawing.ts';
import type { RallarCrdtDocumentRef, RallarCrdtJsonValue } from '@shared/crdt/mod.ts';
import { authorizeTestCrdtCommand, update } from '../crdt-api-test-fixtures.ts';
import type { PGliteSql } from '../../../src/db/pglite-sql-adapter.ts';
import { withPGliteSql } from '../../db/pglite-auth-test-harness.ts';

test('durable drawing append arbitrates competing finishes and records one frozen shape and owner', async () => {
    await withPGliteSql(async database => {
        const { roomRef, scope, candidate, append } = await drawingFixture(database, 4);
        await append('host', 'open', { kind: 'activate', attempt: 1, seed: [] });
        await append('host', 'grant', { kind: 'reserve', attempt: 1, strokeId: 'stroke', principalId: 'guest', sessionId: 'guest' });
        const finish = { kind: 'finish', attempt: 1, strokeId: 'stroke', style: 'paint', packed: [1, 2, 3, 4] };
        assert.equal((await candidate('other', 'steal', finish)).outcome, 'rejected');
        const beforeRevocation = await candidate('guest', 'revoked', finish);
        assert.equal(beforeRevocation.outcome, 'write');
        await database`update runtime_state_store set store_value = '{"status":"removed"}' where store_namespace = ${scope}`;
        await assert.rejects(database.begin(transaction => writePSqlCrdtMutation(transaction, beforeRevocation)));
        await database`update runtime_state_store set store_value = '{"status":"active"}' where store_namespace = ${scope}`;
        const losingWrite = await candidate('guest', 'racing', finish);
        await append('guest', 'done', finish);
        await assert.rejects(database.begin(transaction => writePSqlCrdtMutation(transaction, losingWrite)));
        assert.equal((await candidate('guest', 'racing', finish)).outcome, 'rejected');
        assert.equal((await candidate('guest', 'done', finish)).outcome, 'replay');
        assert.equal((await candidate('other', 'done', finish)).outcome, 'rejected');
        assert.equal((await candidate('other', 'undo', { kind: 'undo', attempt: 1, strokeId: 'stroke' })).outcome, 'rejected');
        assert.equal(await readClosedDrawing(new PSqlRuntimeStateRepository(database), roomRef, 1), null);
        const full = await candidate('host', 'one-more-reservation', { kind: 'reserve', attempt: 1, strokeId: 'last', principalId: 'guest', sessionId: 'guest' });
        assert.equal(full.outcome, 'rejected');
        if (full.outcome === 'rejected') assert.equal(full.code, 'quota-exceeded');
        await append('host', 'frozen', { kind: 'freeze', attempt: 1, expectedSequence: 3 });
        assert.deepEqual((await readClosedDrawing(new PSqlRuntimeStateRepository(database), roomRef, 1))?.strokes,
            [{ strokeId: 'stroke', owner: 'guest', style: 'paint', packed: [1, 2, 3, 4] }]);
        assert.equal((await candidate('guest', 'late', { kind: 'undo', attempt: 1, strokeId: 'stroke' })).outcome, 'rejected');
    });
});

async function drawingFixture(database: PGliteSql, maximum: number) {
    const roomRef = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'test-board' };
    const document: RallarCrdtDocumentRef = { applicationId: 'dropworks', workspaceId: 'default', scope: 'room',
        roomRef, documentId: 'test-board.1', documentType: 'dropworks-drawing-v1' };
    const scope = 'test-drawing-live-authority';
    const slots = [{ namespace: scope, key: 'guest-seat', fields: { status: 'active' } }];
    const authorize = async (command: Parameters<typeof authorizeTestCrdtCommand>[0]) => ({
        ...await authorizeTestCrdtCommand(command), appendGuard: { slotsJson: JSON.stringify(slots), validUntilEpochMs: Date.now() + 60_000 }
    });
    await database`insert into runtime_state_store (store_namespace, store_key, store_value, expire_at_ts)
        values (${scope}, 'guest-seat', '{"status":"active"}', '9999-12-31')`;
    const repository = new PSqlCrdtMutationRepository({ sql: database, authorize }, {
        policies: [{ documentType: 'dropworks-drawing-v1', rollout: 'production', quota: { maxUpdateCount: maximum } }], appendPolicy: dropworksAppendPolicy
    });
    const service = createCrdtMutationService({ repository, serviceId: 'api', appendPolicy: dropworksAppendPolicy });
    const capturedAtEpochMs = Date.now();
    async function candidate(principalId: string, id: string, event: RallarCrdtJsonValue) {
        const actor = { principalId, sessionId: principalId, actorId: principalId, serverId: 'api' };
        const command = await createCrdtMutationCommand({ operation: 'append', document, actor, commandId: id,
            capturedAtEpochMs, expireAtEpochMs: capturedAtEpochMs + 60000, authorizationScope: 'room',
            responseAudience: { kind: 'room', topicId: 'room.crdt', senderSessionId: actor.sessionId, contextId: roomRef.groupId },
            update: { ...update(id, capturedAtEpochMs), document, payload: { kind: 'batch', operations: [
                { kind: 'map.set', path: ['events'], key: id, value: event }
            ] } } });
        const read = await service.read(command);
        return service.compute({ command, read, traceId: 'trace-' + id });
    }
    async function append(principalId: string, id: string, event: RallarCrdtJsonValue) {
        const computed = await candidate(principalId, id, event);
        assert.equal(computed.outcome, 'write');
        await database.begin(transaction => writePSqlCrdtMutation(transaction, computed));
    }
    async function erase(mode: 'destroy-document' | 'redact-payloads') {
        const command = await createCrdtMutationCommand({ operation: 'erase', mode, reason: 'privacy',
            document, actor: { actorId: 'admin', principalId: 'admin', sessionId: 'admin', serverId: 'api' },
            commandId: 'erase', capturedAtEpochMs, expireAtEpochMs: capturedAtEpochMs + 60_000,
            responseAudience: { kind: 'room', topicId: 'room.crdt', senderSessionId: 'admin', contextId: roomRef.groupId } });
        const read = await service.read(command);
        const result = service.compute({ command, read, traceId: 'erase' });
        assert.equal(result.outcome, 'write');
        await database.begin(transaction => writePSqlCrdtMutation(transaction, result));
    }
    return { roomRef, scope, candidate, append, erase };
}

test('bounded projection leaves the final slot available to abandon an open reservation at the production quota', async () => {
    await withPGliteSql(async database => {
        const { candidate, append, roomRef } = await drawingFixture(database, 2048);
        await append('host', 'open', { kind: 'activate', attempt: 1, seed: [] });
        for (let index = 1; index <= 1022; index++) {
            const strokeId = 'stroke-' + index;
            await append('host', 'reserve-' + index, { kind: 'reserve', attempt: 1, strokeId, principalId: 'guest', sessionId: 'guest' });
            await append('host', 'release-' + index, { kind: 'release', attempt: 1, strokeId });
        }
        const last = { kind: 'reserve', attempt: 1, strokeId: 'remaining', principalId: 'guest', sessionId: 'guest' };
        await append('host', 'reserve-remaining', last);
        const next = { ...last, strokeId: 'second', principalId: 'other', sessionId: 'other' };
        const before = await candidate('host', 'reserve-other', next);
        assert.equal(before.outcome, 'write');
        assert.equal(before.read.records.length, 0);
        assert.ok((before.read.projection?.previous?.length ?? Infinity) < 512);
        await database.begin(transaction => writePSqlCrdtMutation(transaction, before));
        const reused = await candidate('host', 'reuse-old-id', { ...next, principalId: 'new', sessionId: 'new', strokeId: 'stroke-1' });
        assert.equal(reused.outcome, 'rejected');
        const release = await candidate('host', 'release-at-cap', { kind: 'release', attempt: 1, strokeId: 'remaining' });
        if (release.outcome !== 'rejected') assert.fail('Expected terminal slot reservation');
        assert.equal(release.code, 'quota-exceeded');
        await append('host', 'abandon', { kind: 'abandon', attempt: 1, expectedSequence: 2047 });
        const closed = await readClosedDrawing(new PSqlRuntimeStateRepository(database), roomRef, 1);
        assert.ok(closed?.abandoned);
        assert.equal(closed.sequence, 2048);
        assert.deepEqual(closed.reservations, []);
    });
}, 120_000);

for (const mode of ['redact-payloads', 'destroy-document'] as const) {
    test(mode + ' clears private drawing ink and claims atomically and prevents recreation', async () => {
        await withPGliteSql(async database => {
            const { append, erase, candidate } = await drawingFixture(database, 10);
            await append('host', 'activate', { kind: 'activate', attempt: 1, seed: [] });
            const countPrivateRows = async () => (await database<{ store_key: string }[]>`select store_key from runtime_state_store
                where store_namespace in ('crdt:append-projection', 'crdt:append-claims')`).length;
            assert.equal(await countPrivateRows(), 2);
            await erase(mode);
            assert.equal(await countPrivateRows(), 0);
            assert.equal((await candidate('host', 'new-activation', { kind: 'activate', attempt: 1, seed: [] })).outcome, 'rejected');
            assert.equal(await countPrivateRows(), 0);
        });
    });
}
