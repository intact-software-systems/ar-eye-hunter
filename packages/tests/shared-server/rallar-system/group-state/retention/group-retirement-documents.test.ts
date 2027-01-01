import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    RTC_TOPOLOGY_ACCEPTED_SNAPSHOTS_NAMESPACE,
    RTC_TOPOLOGY_SNAPSHOTS_NAMESPACE
} from '@shared-server/rallar-system/topology/persistence/rtc-topology-snapshot-repository.ts';
import { RTC_TOPOLOGY_RESHAPE_GATES_NAMESPACE } from '@shared-server/rallar-system/topology/persistence/stored-topology-reshape-gate.ts';
import { RTC_TOPOLOGY_INPUT_FINGERPRINTS_NAMESPACE } from '@shared-server/rallar-system/topology/replay/work/rtc-topology-input-fingerprint.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { GROUP_RETENTION_METADATA_KEY } from '@shared/api/group-retention.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toRallarCrdtDocumentKey, type RallarCrdtDocumentRef } from '@shared/crdt/mod.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import {
    commitRetention,
    createRetentionDatabaseFixture,
    prepareRetention,
    RETENTION_REF,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from './group-retention-database-fixture.ts';

const ARCHIVED_ROOM_LIFETIME_MS = 604_800_000;
const NEIGHBOUR_REF = { ...RETENTION_REF, groupId: 'neighbour-room' };
const SAME_NAME_ELSEWHERE_REF = { ...RETENTION_REF, workspaceId: 'another-workspace' };
const LAYOUT_NAMESPACES = [
    RTC_TOPOLOGY_ACCEPTED_SNAPSHOTS_NAMESPACE,
    RTC_TOPOLOGY_INPUT_FINGERPRINTS_NAMESPACE,
    RTC_TOPOLOGY_RESHAPE_GATES_NAMESPACE,
    RTC_TOPOLOGY_SNAPSHOTS_NAMESPACE
];

let fixture: RetentionDatabaseFixture;

beforeEach(async () => {
    fixture = await createRetentionDatabaseFixture();
    await seedArchivedRoom(fixture);
}, 30_000);

afterEach(async () => {
    await fixture.storage.close();
});

describe('the documents and layouts of a room that retires', () => {
    it('go with the room: each document with its updates and snapshots, and no other document', async () => {
        const { sql } = fixture.storage;
        await seedDocument(sql, toRoomDocument(RETENTION_REF, 'drawing'));
        const { workspaceId: _workspaceId, ...withoutWorkspace } = toRoomDocument(RETENTION_REF, 'no-workspace');
        await seedDocument(sql, withoutWorkspace);
        const kept = [
            toRoomDocument(NEIGHBOUR_REF, 'drawing'),
            toRoomDocument(SAME_NAME_ELSEWHERE_REF, 'drawing'),
            { ...toRoomDocument(RETENTION_REF, RETENTION_REF.groupId), scope: 'app', roomRef: undefined } as const
        ];
        for (const document of kept) {
            await seedDocument(sql, document);
        }

        await reconcile('retire');

        expect(await fixture.repository.findGroup(RETENTION_REF)).toBeUndefined();
        const keptKeys = kept.map(toRallarCrdtDocumentKey).toSorted();
        expect(await readDocumentKeys(sql)).toEqual({ documents: keptKeys, updates: keptKeys, snapshots: keptKeys });
    }, 30_000);

    it('stay for the seven days the room stays archived', async () => {
        const { sql } = fixture.storage;
        await seedDocument(sql, toRoomDocument(RETENTION_REF, 'drawing'));
        await seedLayoutRows(RETENTION_REF);
        fixture.nowEpochMs -= 1;

        await reconcile('a-millisecond-early');

        expect((await fixture.repository.findGroup(RETENTION_REF))?.status).toBe('archived');
        expect((await readDocumentKeys(sql)).documents).toHaveLength(1);
        expect(await readLayoutNamespaces(RETENTION_REF)).toEqual(LAYOUT_NAMESPACES);
    }, 30_000);

    it.each(['active', 'archived'] as const)('stay with a persistent room that is %s, however old it is', async (status) => {
        const { sql } = fixture.storage;
        await makeRoomPersistent(status);
        await seedDocument(sql, toRoomDocument(RETENTION_REF, 'island'));
        await seedLayoutRows(RETENTION_REF);
        fixture.nowEpochMs += 100 * ARCHIVED_ROOM_LIFETIME_MS;

        await reconcile('years-later');

        expect((await fixture.repository.findGroup(RETENTION_REF))?.status).toBe(status);
        expect((await readDocumentKeys(sql)).updates).toHaveLength(1);
        expect(await readLayoutNamespaces(RETENTION_REF)).toEqual(LAYOUT_NAMESPACES);
    }, 30_000);

    it('go five documents with each command, and the room retires with the last of them', async () => {
        const { sql } = fixture.storage;
        await seedDocuments(sql, 11);
        const left = [];
        for (const requestId of ['first-page', 'second-page', 'last-page']) {
            await reconcile(requestId);
            const group = await fixture.repository.findGroup(RETENTION_REF);
            left.push({ documents: (await readDocumentKeys(sql)).documents.length, status: group?.status });
        }
        expect(left).toEqual([
            { documents: 6, status: 'archived' },
            { documents: 1, status: 'archived' },
            { documents: 0, status: undefined }
        ]);
    }, 30_000);

    it('stay, all of them, when the room changed after the command read a full page', async () => {
        const { sql } = fixture.storage;
        await seedDocuments(sql, 7);
        const { computed: stale } = await prepareRetention(fixture, 'page');
        const stored = await readArchivedRoom(fixture);
        await fixture.repository.updateGroup(
            { ...stored.value, status: 'active', archived: null },
            stored.entry.revision
        );

        await expect(commitRetention(fixture, stale)).rejects.toBeInstanceOf(RuntimeStateWriteConflictError);

        expect((await readDocumentKeys(sql)).updates).toHaveLength(7);
        await reconcile('page');
        expect((await readDocumentKeys(sql)).updates).toHaveLength(7);
        expect((await fixture.repository.findGroup(RETENTION_REF))?.status).toBe('active');
    }, 30_000);

    it('go once when two processes hold the same page: one commits, the other is a conflict', async () => {
        const { sql } = fixture.storage;
        await seedDocuments(sql, 7);
        const pages = [await prepareRetention(fixture, 'page'), await prepareRetention(fixture, 'page')];

        const outcomes = await Promise.allSettled(pages.map(({ computed }) => commitRetention(fixture, computed)));

        expect(outcomes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
        expect(outcomes.find(({ status }) => status === 'rejected')).toMatchObject({
            reason: expect.any(RuntimeStateWriteConflictError)
        });
        expect((await readDocumentKeys(sql)).documents).toHaveLength(2);
        await reconcile('last-page');
        expect((await readDocumentKeys(sql)).documents).toEqual([]);
        expect(await fixture.repository.findGroup(RETENTION_REF)).toBeUndefined();
    }, 30_000);

    it('stay together when a document changed after the command read it, and a fresh attempt removes them', async () => {
        const { sql } = fixture.storage;
        const document = toRoomDocument(RETENTION_REF, 'drawing');
        await seedDocument(sql, document);
        const { computed: stale } = await prepareRetention(fixture, 'retire');
        await sql`update crdt_documents set document_revision = document_revision + 1`;

        await expect(commitRetention(fixture, stale)).rejects.toBeInstanceOf(RuntimeStateWriteConflictError);

        expect((await fixture.repository.findGroup(RETENTION_REF))?.status).toBe('archived');
        expect((await readDocumentKeys(sql)).updates).toEqual([toRallarCrdtDocumentKey(document)]);
        await reconcile('retire');
        expect((await readDocumentKeys(sql)).documents).toEqual([]);
        expect(await fixture.repository.findGroup(RETENTION_REF)).toBeUndefined();
    }, 30_000);

    it('go with the layout rows of the room alone, also when one of them no longer decodes', async () => {
        await seedLayoutRows(RETENTION_REF);
        await seedLayoutRows(NEIGHBOUR_REF);

        await reconcile('retire');

        expect(await readLayoutNamespaces(RETENTION_REF)).toEqual([]);
        expect(await readLayoutNamespaces(NEIGHBOUR_REF)).toEqual(LAYOUT_NAMESPACES);
    }, 30_000);
});

async function reconcile(requestId: string): Promise<void> {
    const { computed } = await prepareRetention(fixture, requestId);
    await commitRetention(fixture, computed);
}

async function seedArchivedRoom(target: RetentionDatabaseFixture): Promise<void> {
    await seedRetentionRoom(target);
    const stored = await target.repository.findGroupEntry(RETENTION_REF);
    if (!stored) {
        throw new Error('The room is missing');
    }
    await target.repository.updateGroup({
        ...stored.value,
        status: 'archived',
        deleted: null,
        archived: { ...stored.value.updated, atEpochMs: target.nowEpochMs - ARCHIVED_ROOM_LIFETIME_MS }
    }, stored.entry.revision);
}

async function readArchivedRoom(target: RetentionDatabaseFixture) {
    const stored = await target.repository.findGroupEntry(RETENTION_REF);
    if (stored?.value.status !== 'archived') {
        throw new Error('The archived room is missing');
    }
    return { entry: stored.entry, value: stored.value };
}

/** A room made without a retention, as Fjordfall makes its islands. */
async function makeRoomPersistent(status: 'active' | 'archived'): Promise<void> {
    const stored = await readArchivedRoom(fixture);
    const { [GROUP_RETENTION_METADATA_KEY]: _retention, ...metadata } = stored.value.metadata;
    const group = { ...stored.value, metadata };
    await fixture.repository.updateGroup(
        status === 'archived' ? group : { ...group, status, archived: null },
        stored.entry.revision
    );
}

function toRoomDocument(roomRef: GroupRef, documentId: string): RallarCrdtDocumentRef {
    return {
        applicationId: roomRef.applicationId,
        workspaceId: roomRef.workspaceId,
        scope: 'room',
        documentType: 'drawing',
        documentId,
        roomRef
    };
}

async function seedDocuments(sql: PSqlSql, count: number): Promise<void> {
    for (let index = 0; index < count; index++) {
        await seedDocument(sql, toRoomDocument(RETENTION_REF, `drawing-${index}`));
    }
}

/** The rows a stored document has; their content is not read when they are removed. */
async function seedDocument(sql: PSqlSql, document: RallarCrdtDocumentRef): Promise<void> {
    const key = toRallarCrdtDocumentKey(document);
    await sql`
        insert into crdt_documents (document_key, application_id, workspace_id, document_scope, document_type, document_id,
                                    document_ref, document_revision, last_append_sequence, update_count, snapshot_count)
        values (${key}, ${document.applicationId}, ${document.workspaceId ?? null}, ${document.scope}, ${document.documentType},
                ${document.documentId}, ${JSON.stringify(document)}, 3, 2, 2, 1)`;
    await sql`
        insert into crdt_updates (document_key, append_sequence, update_id, update_envelope, accepted_update_hash, actor_id,
                                  principal_id, session_id, server_id, authorization_scope)
        select ${key}, sequence, 'update-' || sequence, '{}', 'hash', 'owner', 'owner', 'owner-session', 'server', 'room'
        from generate_series(1, 2) sequence`;
    await sql`
        insert into crdt_snapshots (document_key, snapshot_id, append_sequence, snapshot_envelope, reason)
        values (${key}, 'snapshot', 2, '{}', 'compaction')`;
}

async function readDocumentKeys(sql: PSqlSql) {
    const rows = await sql<{ place: 'documents' | 'updates' | 'snapshots'; document_key: string; }[]>`
        select 'documents' as place, document_key from crdt_documents
        union select 'updates', document_key from crdt_updates
        union select 'snapshots', document_key from crdt_snapshots`;
    const readPlace = (place: string) => rows.filter((row) => row.place === place).map((row) => row.document_key).toSorted();
    return { documents: readPlace('documents'), updates: readPlace('updates'), snapshots: readPlace('snapshots') };
}

async function seedLayoutRows(roomRef: GroupRef): Promise<void> {
    for (const namespace of LAYOUT_NAMESPACES) {
        await fixture.runtime.upsert({
            namespace,
            key: groupStateGroupStorageKey(roomRef),
            value: JSON.stringify({ layout: 'of an older format' }),
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        });
    }
}

async function readLayoutNamespaces(roomRef: GroupRef): Promise<readonly string[]> {
    const entries = await Promise.all(
        LAYOUT_NAMESPACES.map((namespace) => fixture.runtime.findEntry(namespace, groupStateGroupStorageKey(roomRef)))
    );
    return LAYOUT_NAMESPACES.filter((_namespace, index) => entries[index] !== undefined);
}
