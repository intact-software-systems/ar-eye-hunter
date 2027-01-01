import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { GROUPS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { startGroupRetentionReconciliation } from '@shared-server/rallar-system/group-state/retention/reconcile-group-retention.ts';
import { GROUP_RETENTION_METADATA_KEY } from '@shared/api/group-retention.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createManualTimers } from '../../../../shared/resilience/manual-timers.ts';
import { createAppInboxTestResilience } from '../../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import {
    commitMutation,
    createRetentionDatabaseFixture,
    prepareMutation,
    requireMutationWrite,
    RETENTION_REF,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from './group-retention-database-fixture.ts';
import { createRetentionInbox } from './group-retention-inbox-fixture.ts';

const MINUTE_MS = 60_000;
const ENDED_ROOM_LIFETIME_MS = 604_800_000;

let fixture: RetentionDatabaseFixture;

beforeEach(async () => {
    fixture = await createRetentionDatabaseFixture();
    await seedRetentionRoom(fixture);
    await seedRoomDocument();
}, 30_000);

afterEach(async () => {
    await fixture.storage.close();
});

describe('a temporary room that its owner deleted', () => {
    it('retires with its documents seven days after the deletion, and keeps the moment of the deletion', async () => {
        const deletedAtEpochMs = fixture.nowEpochMs;
        await deleteRoomAsOwner();

        fixture.nowEpochMs = deletedAtEpochMs + ENDED_ROOM_LIFETIME_MS - 1;
        await scanOnce();
        expect((await fixture.repository.findGroup(RETENTION_REF))?.status).toBe('deleted');
        expect(await countDocuments()).toBe(1);

        fixture.nowEpochMs = deletedAtEpochMs + ENDED_ROOM_LIFETIME_MS;
        await scanOnce();
        expect(await fixture.repository.findGroup(RETENTION_REF)).toBeUndefined();
        expect(await fixture.repository.listMembers(RETENTION_REF)).toEqual([]);
        expect(await countDocuments()).toBe(0);
        const retired = await fixture.runtime.findEntry(GROUPS_NAMESPACE, groupStateGroupStorageKey(RETENTION_REF));
        expect(JSON.parse(retired!.value)).toMatchObject({ kind: 'retired-group', deletedAtEpochMs });
    }, 30_000);

    it('stays with its documents when it was a persistent room', async () => {
        await deleteRoomAsOwner();
        const stored = await fixture.repository.findGroupEntry(RETENTION_REF);
        const { [GROUP_RETENTION_METADATA_KEY]: _retention, ...metadata } = stored!.value.metadata;
        await fixture.repository.updateGroup({ ...stored!.value, metadata }, stored!.entry.revision);

        fixture.nowEpochMs += 100 * ENDED_ROOM_LIFETIME_MS;
        await scanOnce();

        expect((await fixture.repository.findGroup(RETENTION_REF))?.status).toBe('deleted');
        expect(await countDocuments()).toBe(1);
    }, 30_000);
});

async function deleteRoomAsOwner(): Promise<void> {
    const { computed } = await prepareMutation(
        fixture,
        mutationDescriptor({
            operation: 'updateGroup',
            scope: RETENTION_REF,
            groupId: RETENTION_REF.groupId,
            request: { requestId: 'delete-room', actorPrincipalId: 'owner', status: 'deleted' }
        })
    );
    await commitMutation(fixture, requireMutationWrite(computed));
}

/** One scan of the rooms, and the commands it queued. */
async function scanOnce(): Promise<void> {
    const timers = createManualTimers(fixture.nowEpochMs);
    const process = createRetentionInbox(fixture);
    const failures: Error[] = [];
    const stop = startGroupRetentionReconciliation({
        repository: fixture.repository,
        enqueue: async (command) => {
            await process.inbox.enqueueGroupRetention(command);
        },
        timers,
        now: () => fixture.nowEpochMs,
        onFailure: (error) => failures.push(error),
        intervalMs: MINUTE_MS,
        pageSize: 100
    });
    await timers.advance(MINUTE_MS);
    await stop();
    await process.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
    expect(failures).toEqual([]);
}

async function seedRoomDocument(): Promise<void> {
    await fixture.storage.sql`
        insert into crdt_documents (document_key, application_id, workspace_id, document_scope, document_type, document_id,
                                    document_ref, document_revision, last_append_sequence, update_count, snapshot_count)
        values ('drawing', ${RETENTION_REF.applicationId}, ${RETENTION_REF.workspaceId}, 'room', 'drawing', 'drawing',
                ${JSON.stringify({ roomRef: RETENTION_REF })}, 1, 0, 0, 0)`;
}

async function countDocuments(): Promise<number> {
    const [{ documents }] = await fixture.storage.sql<readonly { documents: number; }[]>`
        select count(*)::int as documents from crdt_documents`;
    return documents;
}
