import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { createCrdtMutationCommand } from '@shared-server/rallar-system/crdt/mutation/crdt-mutation-command-codec.ts';
import {
    CrdtMutationConflictError,
    type CrdtEraseCommand,
    type CrdtMutationCommand,
    type CrdtMutationComputed,
    type CrdtMutationResult,
    type CreateCrdtMutationCommandInput
} from '@shared-server/rallar-system/crdt/mutation/crdt-mutation-contracts.ts';
import {
    createCrdtMutationService,
    type CrdtMutationService
} from '@shared-server/rallar-system/crdt/mutation/create-crdt-mutation-service.ts';
import { PSqlCrdtLogRepository } from '@shared-server/rallar-system/crdt/persistence/psql-crdt-log-repository.ts';
import {
    PSqlCrdtMutationRepository,
    writePSqlCrdtMutation
} from '@shared-server/rallar-system/crdt/persistence/psql-crdt-mutation-repository.ts';
import { toRallarCrdtDocumentKey, type RallarCrdtDocumentRef } from '@shared/crdt/mod.ts';

import type { PGliteSql } from '../../../src/db/pglite-sql-adapter.ts';
import { withPGliteSql } from '../../db/pglite-auth-test-harness.ts';
import { authorizeTestCrdtCommand, update } from '../crdt-api-test-fixtures.ts';

const ERASED = update('identity', 0).document;
const KEPT: RallarCrdtDocumentRef = { ...ERASED, documentId: 'document-2' };

interface StoredContent {
    readonly updates: number;
    readonly snapshots: number;
}

test('erasing a document removes its edits and snapshots, and those of no other document', async () => {
    await withDrawnDocuments(async ({ sql, apply }) => {
        const result = await apply(eraseCommand('destroy-document', 10));

        assert.equal(result.status, 'accepted');
        assert.equal(result.appendSequence, 2);
        assert.deepEqual(await readStoredContent(sql, ERASED), { updates: 0, snapshots: 0 });
        assert.deepEqual(await readStoredContent(sql, KEPT), { updates: 2, snapshots: 1 });
    });
});

test('a reader of an erased document gets an empty page, and the row says what is left', async () => {
    await withDrawnDocuments(async ({ sql, apply }) => {
        await apply(eraseCommand('destroy-document', 10));
        const log = new PSqlCrdtLogRepository(sql);

        const page = await log.listAfter({ document: ERASED });
        assert.deepEqual(page.records, []);
        assert.equal(page.hasMore, false);
        assert.equal(await log.readSnapshot(ERASED), undefined);
        assert.equal((await log.verifyIntegrity(ERASED)).valid, true);
        const metadata = await log.readDocumentMetadata(ERASED);
        assert.deepEqual(
            metadata && [metadata.lifecycle, metadata.destroyedAtEpochMs, metadata.lastAppendSequence],
            ['destroyed', 10, 2]
        );
        assert.deepEqual(
            metadata && [metadata.updateCount, metadata.snapshotCount, metadata.storedUpdateBytes],
            [0, 0, 0]
        );
    });
});

test('a late edit and a repeated one bring nothing back, and a second erase is accepted', async () => {
    await withDrawnDocuments(async ({ sql, apply }) => {
        await apply(eraseCommand('destroy-document', 10));

        assert.equal((await apply(appendCommand(ERASED, 'late', 11))).code, 'document-destroyed');
        assert.equal((await apply(appendCommand(ERASED, 'document-1-first', 12))).code, 'document-destroyed');
        assert.equal((await apply(eraseCommand('destroy-document', 13))).status, 'accepted');
        assert.deepEqual(await readStoredContent(sql, ERASED), { updates: 0, snapshots: 0 });
    });
});

test('an edit that arrives while a document is erased makes the erase start again, and nothing goes', async () => {
    await withDrawnDocuments(async ({ sql, service, apply }) => {
        const erase = await computeMutation(service, eraseCommand('destroy-document', 10));
        await apply(appendCommand(ERASED, 'meanwhile', 11));

        await assert.rejects(
            sql.begin(async (transaction) => await writePSqlCrdtMutation(transaction, erase)),
            CrdtMutationConflictError
        );
        assert.deepEqual(await readStoredContent(sql, ERASED), { updates: 3, snapshots: 1 });
    });
});

test('an erase whose transaction fails keeps the edits and snapshots', async () => {
    await withDrawnDocuments(async ({ sql, service }) => {
        const erase = await computeMutation(service, eraseCommand('destroy-document', 10));

        await assert.rejects(
            sql.begin(async (transaction) => {
                await writePSqlCrdtMutation(transaction, erase);
                throw new Error('the result was not stored');
            }),
            /the result was not stored/
        );
        assert.deepEqual(await readStoredContent(sql, ERASED), { updates: 2, snapshots: 1 });
    });
});

test('a redacted export and a changed lifecycle remove nothing', async () => {
    await withDrawnDocuments(async ({ sql, apply }) => {
        await apply(eraseCommand('redact-payloads', 10));
        await apply(lifecycleCommand('destroyed', 11));

        assert.deepEqual(await readStoredContent(sql, ERASED), { updates: 2, snapshots: 1 });
    });
});

test('an erased document that is opened again goes on after the position it had', async () => {
    await withDrawnDocuments(async ({ sql, apply }) => {
        await apply(eraseCommand('destroy-document', 10));
        await apply(lifecycleCommand('active', 11));

        assert.equal((await apply(appendCommand(ERASED, 'new', 12))).appendSequence, 3);
        assert.equal((await apply(appendCommand(ERASED, 'new', 13))).status, 'replay');
        assert.equal((await apply(compactCommand(ERASED, 14))).status, 'accepted');
        assert.deepEqual(await readStoredContent(sql, ERASED), { updates: 1, snapshots: 1 });
    });
});

test('a snapshot read while the document is erased finds none', async () => {
    await withDrawnDocuments(async ({ sql, apply }) => {
        const log = new PSqlCrdtLogRepository(
            changeAfterFirstRead(sql, async () => await apply(eraseCommand('destroy-document', 10)))
        );

        assert.equal(await log.readSnapshot(ERASED), undefined);
    });
});

test('a snapshot read while the document is compacted finds the new one', async () => {
    await withDrawnDocuments(async ({ sql, apply }) => {
        const log = new PSqlCrdtLogRepository(
            changeAfterFirstRead(sql, async () => {
                await apply(appendCommand(KEPT, 'meanwhile', 10));
                return await apply(compactCommand(KEPT, 11));
            })
        );

        assert.equal((await log.readSnapshot(KEPT))?.snapshotId, 'snapshot-11');
    });
});

interface DrawnDocuments {
    readonly sql: PGliteSql;
    readonly service: CrdtMutationService;
    readonly apply: (command: CreateCrdtMutationCommandInput) => Promise<CrdtMutationResult>;
}

/** Two documents of one room, each with two edits and a snapshot. */
async function withDrawnDocuments(use: (documents: DrawnDocuments) => Promise<void>): Promise<void> {
    await withPGliteSql(async (sql) => {
        const service = createCrdtMutationService({
            repository: new PSqlCrdtMutationRepository(
                { sql, authorize: authorizeTestCrdtCommand },
                { policies: [{ documentType: 'checklist', rollout: 'production' }] }
            ),
            serviceId: 'server-1'
        });
        const apply = async (command: CreateCrdtMutationCommandInput) => {
            const computed = await computeMutation(service, command);
            return await sql.begin(async (transaction) => await writePSqlCrdtMutation(transaction, computed));
        };
        for (const document of [ERASED, KEPT]) {
            await apply(appendCommand(document, `${document.documentId}-first`, 1));
            await apply(appendCommand(document, `${document.documentId}-second`, 2));
            await apply(compactCommand(document, 3));
        }
        await use({ sql, service, apply });
    });
}

/** Commits one change after the first statement a reader sends, and before its next one. */
function changeAfterFirstRead(sql: PGliteSql, change: () => Promise<CrdtMutationResult>): PGliteSql {
    let changed = false;
    return new Proxy(sql, {
        async apply(target, receiver, parameters) {
            const rows = await Reflect.apply(target, receiver, parameters);
            if (!changed) {
                changed = true;
                assert.equal((await change()).status, 'accepted');
            }
            return rows;
        }
    });
}

async function computeMutation(
    service: CrdtMutationService,
    input: CreateCrdtMutationCommandInput
): Promise<CrdtMutationComputed> {
    const command: CrdtMutationCommand = await createCrdtMutationCommand(input);
    const read = await service.read(command);
    const computed = service.compute({ command, read, traceId: 'trace-erased-content' });
    assert.deepEqual(service.validate({ command, read, computed, traceId: 'trace-erased-content' }), []);
    return computed;
}

async function readStoredContent(sql: PGliteSql, document: RallarCrdtDocumentRef): Promise<StoredContent> {
    const documentKey = toRallarCrdtDocumentKey(document);
    const [row] = await sql<StoredContent[]>`
        select (select count(*)::int from crdt_updates where document_key = ${documentKey}) as updates,
               (select count(*)::int from crdt_snapshots where document_key = ${documentKey}) as snapshots`;
    assert.ok(row);
    return row;
}

function toCommandFacts(document: RallarCrdtDocumentRef, name: string, capturedAtEpochMs: number) {
    return {
        commandId: `${name}-${document.documentId}-${capturedAtEpochMs}`,
        actor: { actorId: 'actor-1', principalId: 'client-1', sessionId: 'session-1', serverId: 'server-1' },
        capturedAtEpochMs,
        expireAtEpochMs: capturedAtEpochMs + 60_000,
        document
    };
}

function toAdministrationFacts(document: RallarCrdtDocumentRef, name: string, capturedAtEpochMs: number) {
    return {
        ...toCommandFacts(document, name, capturedAtEpochMs),
        responseAudience: { kind: 'admin', senderSessionId: 'session-1', topicId: 'crdt.admin', contextId: 'group-1' }
    } as const;
}

function appendCommand(
    document: RallarCrdtDocumentRef,
    updateId: string,
    capturedAtEpochMs: number
): CreateCrdtMutationCommandInput {
    return {
        ...toCommandFacts(document, updateId, capturedAtEpochMs),
        operation: 'append',
        update: { ...update(updateId, 0), document },
        authorizationScope: 'room',
        responseAudience: { kind: 'room', senderSessionId: 'session-1', topicId: 'room.crdt', contextId: 'group-1' }
    };
}

function compactCommand(document: RallarCrdtDocumentRef, capturedAtEpochMs: number): CreateCrdtMutationCommandInput {
    return {
        ...toAdministrationFacts(document, 'compact', capturedAtEpochMs),
        operation: 'compact',
        snapshotId: `snapshot-${capturedAtEpochMs}`,
        snapshot: null,
        reason: 'erased-content-test'
    };
}

function eraseCommand(mode: CrdtEraseCommand['mode'], capturedAtEpochMs: number): CreateCrdtMutationCommandInput {
    return {
        ...toAdministrationFacts(ERASED, 'erase', capturedAtEpochMs),
        operation: 'erase',
        mode,
        reason: 'erased-content-test'
    };
}

function lifecycleCommand(lifecycle: 'active' | 'destroyed', capturedAtEpochMs: number): CreateCrdtMutationCommandInput {
    return {
        ...toAdministrationFacts(ERASED, 'lifecycle', capturedAtEpochMs),
        operation: 'lifecycle',
        lifecycle,
        retentionAction: { kind: 'preserve' },
        quotaAction: { kind: 'preserve' },
        projectionIdsAction: { kind: 'preserve' }
    };
}
