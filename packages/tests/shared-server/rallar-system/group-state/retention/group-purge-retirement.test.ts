import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { PSqlAdminExpiredDataPruner } from '@shared-server/rallar-system/admin-operations/postgres/p-sql-admin-expired-data-pruner.ts';
import { PSqlAdminPruneRepository } from '@shared-server/rallar-system/admin-operations/postgres/p-sql-admin-prune-repository.ts';
import { GroupClosureService } from '@shared-server/rallar-system/group-state/closure/group-closure-service.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { GROUPS_NAMESPACE, MEMBERS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import {
    ROOM_MOVE_LISTS_NAMESPACE,
    ROOM_MOVES_NAMESPACE,
    roomMoveStorageKey
} from '@shared-server/rallar-system/room-move-lists/room-move-list-storage.ts';
import {
    ROOM_VIEWINGS_NAMESPACE,
    toViewedRoomStorageKey,
    VIEWED_ROOMS_NAMESPACE
} from '@shared-server/rallar-system/room-viewing/room-viewing-storage.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import {
    commitMutation,
    commitRetention,
    createRetentionDatabaseFixture,
    prepareMutation,
    prepareRetention,
    requireMutationWrite,
    RETENTION_REF,
    type RetentionDatabaseFixture
} from './group-retention-database-fixture.ts';

const STARTED_AT_EPOCH_MS = Date.now();
const PURGE_AT_EPOCH_MS = STARTED_AT_EPOCH_MS + 10_000;

let fixture: RetentionDatabaseFixture;
beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: STARTED_AT_EPOCH_MS });
    fixture = await createRetentionDatabaseFixture();
});
afterEach(async () => {
    vi.useRealTimers();
    await fixture.storage.close();
});

describe('a room\'s purge time', () => {
    it('deletes what the room holds and retires its name', async () => {
        await seedRoomWithPurgeTime();
        await seedMoveList();
        advanceTo(PURGE_AT_EPOCH_MS);

        const { computed } = await prepareRetention(fixture, 'purge-room');
        expect(computed).toMatchObject({
            outcome: 'write',
            group: { status: 'deleted' },
            persistence: { eventWrite: { event: { eventType: 'group-deleted', reason: 'room-purge-time' } } }
        });
        await commitRetention(fixture, computed);

        expect(await fixture.repository.readRetirementEntries(RETENTION_REF)).toEqual([]);
        expect(JSON.parse((await readGroupRow())!.value)).toMatchObject({ kind: 'retired-group' });
        expect(await createAgain('create-after-retirement')).toMatchObject({ outcome: 'rejected', rejectionCode: 'group-retired' });
    }, 30_000);

    it('deletes the players\' agreement to show the room, and what finds the room by its viewing id', async () => {
        await seedRoomWithPurgeTime();
        await seedViewing('viewing-1');
        advanceTo(PURGE_AT_EPOCH_MS);

        await commitRetention(fixture, (await prepareRetention(fixture, 'purge-viewed-room')).computed);

        expect(await fixture.runtime.findAllEntries(ROOM_VIEWINGS_NAMESPACE)).toEqual([]);
        expect(await fixture.runtime.findAllEntries(VIEWED_ROOMS_NAMESPACE)).toEqual([]);
    }, 30_000);

    it('changes nothing before it has passed', async () => {
        await seedRoomWithPurgeTime();
        advanceTo(PURGE_AT_EPOCH_MS - 1);

        expect((await prepareRetention(fixture, 'early')).computed.outcome).toBe('no-op');
        expect(await createAgain('create-before')).toMatchObject({ outcome: 'rejected', rejectionCode: 'group-already-exists' });
    }, 30_000);

    it('retires an archived room too', async () => {
        await seedRoomWithPurgeTime();
        const stored = (await fixture.repository.findGroupEntry(RETENTION_REF))!;
        await fixture.repository.updateGroup(
            { ...stored.value, status: 'archived', archived: stored.value.updated, deleted: null },
            stored.entry.revision
        );
        advanceTo(PURGE_AT_EPOCH_MS);

        await commitRetention(fixture, (await prepareRetention(fixture, 'purge-archived')).computed);

        expect(await fixture.repository.readRetirementEntries(RETENTION_REF)).toEqual([]);
    }, 30_000);

    it('keeps the name from the purge time on, before the retirement has run', async () => {
        await seedRoomWithPurgeTime();
        advanceTo(PURGE_AT_EPOCH_MS);

        expect(await createAgain('create-before-retirement')).toMatchObject({ outcome: 'rejected', rejectionCode: 'group-retired' });
        expect(await fixture.repository.findGroup(RETENTION_REF)).toBeUndefined();
        expect((await fixture.repository.listGroupsPage({ limit: 10 })).groups.map(({ groupId }) => groupId)).toEqual([RETENTION_REF.groupId]);
    }, 30_000);

    it('keeps the name while the presence summary of its id is stored', async () => {
        await seedRoomWithPurgeTime();
        await fixture.repository.removeGroup(RETENTION_REF);

        expect(await createAgain('create-same-name')).toMatchObject({ outcome: 'rejected', rejectionCode: 'group-retired' });
    }, 30_000);

    it('leaves the room\'s own row to the retirement when an administrator prunes expired rows', async () => {
        await seedRoomWithPurgeTime();
        await fixture.runtime.upsert({ namespace: 'other', key: 'expired', value: '{}', expireAtTimestamp: PURGE_AT_EPOCH_MS });
        advanceTo(PURGE_AT_EPOCH_MS + 1_000);

        const page = await new PSqlAdminPruneRepository(fixture.storage.sql).readPage({
            category: 'runtime-state',
            expireAtEpochMs: fixture.nowEpochMs,
            afterCursor: null,
            pageSize: 100,
            excludedResourceKey: null,
            appData: null
        });

        expect(page.candidates.map(({ rowId }) => rowId)).toEqual([JSON.stringify(['other', 'expired'])]);
        expect(
            await new PSqlAdminExpiredDataPruner(fixture.storage.sql).countExpired('runtime-state', {
                cutoffEpochMs: fixture.nowEpochMs
            })
        ).toBe(1);
    }, 30_000);

    it.each([0, -1])('refuses a create with a purge time %d ms from now', async (offsetMs) => {
        expect((await prepareMutation(fixture, describeCreate('create-past', STARTED_AT_EPOCH_MS + offsetMs))).computed)
            .toMatchObject({ outcome: 'rejected', rejectionCode: 'group-mutation-rejected' });
    }, 30_000);

    it('refuses an update that sets a purge time that is not in the future', async () => {
        await seedRoomWithPurgeTime();
        advanceTo(STARTED_AT_EPOCH_MS + 1_000);

        for (const purgeAfterEpochMs of [1, STARTED_AT_EPOCH_MS, STARTED_AT_EPOCH_MS + 1_000]) {
            expect(await updateRoom(`purge-${purgeAfterEpochMs}`, { purgeAfterEpochMs }))
                .toMatchObject({ outcome: 'rejected', rejectionCode: 'group-mutation-rejected' });
        }
        expect(await updateRoom('purge-later', { purgeAfterEpochMs: STARTED_AT_EPOCH_MS + 1_001 })).toMatchObject({ outcome: 'write' });
    }, 30_000);

    it('lets an update of another field through until the purge time, with that purge time in it or not', async () => {
        await seedRoomWithPurgeTime();
        advanceTo(PURGE_AT_EPOCH_MS - 1);

        expect(await updateRoom('rename', { displayName: 'Renamed' })).toMatchObject({ outcome: 'write' });
        expect(await updateRoom('rename-same-purge-time', { displayName: 'Renamed', purgeAfterEpochMs: PURGE_AT_EPOCH_MS }))
            .toMatchObject({ outcome: 'write' });
    }, 30_000);

    it('ends an administrator\'s view of the room: closing it finds no room', async () => {
        await seedRoomWithPurgeTime();
        advanceTo(PURGE_AT_EPOCH_MS);
        const closure = new GroupClosureService({
            retention: fixture.retention,
            authSessions: { findBySessionId: async () => undefined },
            adminClientIds: ['admin']
        });
        const command = { groupRef: RETENTION_REF, requestId: 'close', administratorClientId: 'admin', administratorSessionId: 'admin-session' };

        const read = await closure.read(command, closure.capture(command, fixture.nowEpochMs), { attemptCount: 1, traceId: 'trace-close' });

        expect(closure.compute(read)).toEqual({ outcome: 'absent' });
    }, 30_000);
});

function advanceTo(epochMs: number): void {
    vi.setSystemTime(epochMs);
    fixture.nowEpochMs = epochMs;
}

async function seedRoomWithPurgeTime(): Promise<void> {
    const { computed } = await prepareMutation(fixture, describeCreate('create-first', PURGE_AT_EPOCH_MS));
    await commitMutation(fixture, requireMutationWrite(computed));
    expect(await fixture.runtime.findAllEntries(MEMBERS_NAMESPACE)).toHaveLength(1);
}

async function updateRoom(requestId: string, change: { readonly displayName?: string; readonly purgeAfterEpochMs?: number; }) {
    return (await prepareMutation(
        fixture,
        mutationDescriptor({
            operation: 'updateGroup',
            scope: RETENTION_REF,
            groupId: RETENTION_REF.groupId,
            request: { requestId, actorPrincipalId: 'owner', ...change }
        })
    )).computed;
}

async function createAgain(requestId: string) {
    return (await prepareMutation(fixture, describeCreate(requestId, undefined))).computed;
}

function describeCreate(requestId: string, purgeAfterEpochMs: number | undefined) {
    return mutationDescriptor({
        operation: 'createGroup',
        scope: RETENTION_REF,
        groupId: RETENTION_REF.groupId,
        request: {
            requestId,
            groupId: RETENTION_REF.groupId,
            displayName: 'Room with a purge time',
            kind: 'room',
            joinMode: 'open',
            createdByPrincipalId: 'owner',
            actorPrincipalId: 'owner',
            publicationGrants: { 'room.feed': { publish: true, subscribe: true } },
            ...(purgeAfterEpochMs === undefined ? {} : { purgeAfterEpochMs })
        }
    });
}

async function seedMoveList(): Promise<void> {
    const list = {
        listId: 'match-1',
        rulesId: 'rules@1',
        seats: [{ seat: 1, principalId: 'owner' }],
        openedAtEpochMs: STARTED_AT_EPOCH_MS,
        lastNumber: 1,
        listBytes: 10,
        reports: []
    };
    const move = { number: 1, seat: 1, acceptedAtEpochMs: STARTED_AT_EPOCH_MS, value: { card: 7 } };
    await putRow(ROOM_MOVE_LISTS_NAMESPACE, groupStateGroupStorageKey(RETENTION_REF), { roomRef: RETENTION_REF, ...list });
    await putRow(ROOM_MOVES_NAMESPACE, roomMoveStorageKey(RETENTION_REF, 1), { roomRef: RETENTION_REF, move });
}

async function seedViewing(viewingId: string): Promise<void> {
    const agreements = [{ principalId: 'owner', participationKey: 'first-stay' }];
    await putRow(ROOM_VIEWINGS_NAMESPACE, groupStateGroupStorageKey(RETENTION_REF), {
        roomRef: RETENTION_REF,
        withdrawalCount: 0,
        viewing: { viewingId, subjectId: 'match-1', agreements }
    });
    await putRow(VIEWED_ROOMS_NAMESPACE, toViewedRoomStorageKey(viewingId), RETENTION_REF);
}

async function putRow(namespace: string, key: string, value: object): Promise<void> {
    await fixture.runtime.upsert({ namespace, key, value: JSON.stringify(value), expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP });
}

async function readGroupRow() {
    return await fixture.runtime.findEntry(GROUPS_NAMESPACE, groupStateGroupStorageKey(RETENTION_REF));
}
