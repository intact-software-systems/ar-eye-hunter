import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { GROUPS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { startGroupRetentionReconciliation } from '@shared-server/rallar-system/group-state/retention/reconcile-group-retention.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createManualTimers } from '../../../../shared/resilience/manual-timers.ts';
import { createAppInboxTestResilience } from '../../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import {
    commitMutation,
    commitRetention,
    createRetentionDatabaseFixture,
    prepareMutation,
    requireMutationWrite,
    RETENTION_REF,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from './group-retention-database-fixture.ts';
import { createRetentionInbox } from './group-retention-inbox-fixture.ts';

const MINUTE_MS = 60_000;
const ARCHIVED_ROOM_LIFETIME_MS = 604_800_000;
const FIRST_KEY = groupStateGroupStorageKey({ ...RETENTION_REF, groupId: 'a-first-row' });
const LAST_REF = { ...RETENTION_REF, groupId: 'z-last-room' };

let fixture: RetentionDatabaseFixture;
beforeEach(async () => {
    fixture = await createRetentionDatabaseFixture();
});
afterEach(async () => {
    vi.restoreAllMocks();
    await fixture.storage.close();
});

describe('the scan that retires rooms', () => {
    it.each([
        ['live', NEVER_EXPIRE_AT_TIMESTAMP],
        ['long expired', 1]
    ])('passes over a row it cannot read, %s, and says so', async (_label, expireAtTimestamp) => {
        const warnings: string[] = [];
        vi.spyOn(console, 'warn').mockImplementation((line: string) => {
            warnings.push(line);
        });
        await fixture.runtime.upsert({ namespace: GROUPS_NAMESPACE, key: FIRST_KEY, value: '{"kind":"room"}', expireAtTimestamp });
        await seedArchivedRoom();
        await seedRoomWithPurgeTime(LAST_REF, fixture.nowEpochMs + 1_000);

        await scan(3);

        expect(await isRetired(RETENTION_REF)).toBe(true);
        expect(await isRetired(LAST_REF)).toBe(true);
        expect(warnings).toContainEqual(expect.stringContaining(FIRST_KEY));
    }, 30_000);

    it('retires a room past its purge time in the first run, however many retired names come before it', async () => {
        for (const groupId of ['a-retired', 'b-retired', 'c-retired']) {
            await seedRetiredName({ ...RETENTION_REF, groupId });
        }
        await seedRoomWithPurgeTime(LAST_REF, fixture.nowEpochMs + 1_000);

        await scan(1);

        expect(await isRetired(LAST_REF)).toBe(true);
    }, 30_000);

    it('leaves a room alone before its purge time', async () => {
        await seedRoomWithPurgeTime(LAST_REF, fixture.nowEpochMs + 10 * MINUTE_MS);

        await scan(1);

        expect(await isRetired(LAST_REF)).toBe(false);
    }, 30_000);
});

/** Each run looks at one stored row, and its commands run before the next. */
async function scan(runs: number): Promise<void> {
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
        pageSize: 1
    });
    for (let run = 0; run < runs; run += 1) {
        fixture.nowEpochMs += MINUTE_MS;
        await timers.advance(MINUTE_MS);
        await process.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
    }
    await stop();
    expect(failures).toEqual([]);
}

async function seedArchivedRoom(): Promise<void> {
    await seedRetentionRoom(fixture);
    const stored = (await fixture.repository.findGroupEntry(RETENTION_REF))!;
    await fixture.repository.updateGroup({
        ...stored.value,
        status: 'archived',
        archived: { ...stored.value.updated, atEpochMs: fixture.nowEpochMs - ARCHIVED_ROOM_LIFETIME_MS },
        deleted: null
    }, stored.entry.revision);
}

async function seedRoomWithPurgeTime(ref: GroupRef, purgeAfterEpochMs: number): Promise<void> {
    const { computed } = await prepareMutation(
        fixture,
        mutationDescriptor({
            operation: 'createGroup',
            scope: ref,
            groupId: ref.groupId,
            request: {
                requestId: `create-${ref.groupId}`,
                groupId: ref.groupId,
                displayName: 'Room with a purge time',
                kind: 'room',
                joinMode: 'open',
                createdByPrincipalId: 'owner',
                actorPrincipalId: 'owner',
                purgeAfterEpochMs
            }
        })
    );
    await commitMutation(fixture, requireMutationWrite(computed));
}

async function seedRetiredName(ref: GroupRef): Promise<void> {
    await seedRoomWithPurgeTime(ref, fixture.nowEpochMs + 1_000);
    fixture.nowEpochMs += 1_000;
    const ingress = fixture.retention.capture({ groupRef: ref, requestId: `retire-${ref.groupId}`, observedAtEpochMs: fixture.nowEpochMs });
    const read = await fixture.retention.read(ingress, { attemptCount: 1, traceId: 'trace-retention-scan' });
    await commitRetention(fixture, fixture.retention.compute(read));
}

async function isRetired(ref: GroupRef): Promise<boolean> {
    const stored = await fixture.runtime.findEntry(GROUPS_NAMESPACE, groupStateGroupStorageKey(ref));
    return JSON.parse(stored!.value).kind === 'retired-group';
}
