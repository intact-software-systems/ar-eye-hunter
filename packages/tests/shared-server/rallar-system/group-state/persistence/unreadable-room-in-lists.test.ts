import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { GROUPS_NAMESPACE, MEMBERS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { groupStateMemberStorageKey } from '@shared-server/rallar-system/group-state/persistence/membership/group-membership-storage-key.ts';
import { GroupStateCurrentSnapshotCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-current-snapshot-cache.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import {
    createRetentionDatabaseFixture,
    RETENTION_REF,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from '../retention/group-retention-database-fixture.ts';

const SCOPE = { applicationId: RETENTION_REF.applicationId, workspaceId: RETENTION_REF.workspaceId };
const READABLE_REF = { ...RETENTION_REF, groupId: 'readable-room' };
const UNREADABLE_REF = { ...RETENTION_REF, groupId: 'broken-room' };

let fixture: RetentionDatabaseFixture;
beforeEach(async () => {
    fixture = await createRetentionDatabaseFixture();
    await seedRetentionRoom(fixture, READABLE_REF);
    await seedRetentionRoom(fixture, UNREADABLE_REF);
});
afterEach(async () => {
    vi.restoreAllMocks();
    await fixture.storage.close();
});

describe('a list and a room it cannot read', () => {
    it.each([
        ['contradicts itself', seedWrongMemberCount],
        ['has an own row that does not decode', async () => await putRow(GROUPS_NAMESPACE, groupStateGroupStorageKey(UNREADABLE_REF), '{"kind":"room"}')],
        ['has an own row that is no JSON', async () => await putRow(GROUPS_NAMESPACE, groupStateGroupStorageKey(UNREADABLE_REF), '{')],
        ['has a member row that does not decode', seedUnreadableMember]
    ])('leaves out a room that %s and says so', async (_label, breakRoom) => {
        await breakRoom();
        const warnings = collectWarnings();

        expect(toGroupIds(await fixture.repository.listSnapshots(SCOPE))).toEqual([READABLE_REF.groupId]);
        expect(toGroupIds((await fixture.repository.listSnapshotsPage(SCOPE, { limit: 10 })).snapshots)).toEqual([READABLE_REF.groupId]);

        expect(warnings).toEqual([expect.stringContaining(groupStateGroupStorageKey(UNREADABLE_REF))]);
    }, 30_000);

    it('leaves the room out of a member\'s own list', async () => {
        await seedWrongMemberCount();
        const warnings = collectWarnings();

        expect(toGroupIds(await listForOwner())).toEqual([READABLE_REF.groupId]);
        expect(warnings).toEqual([expect.stringContaining(groupStateGroupStorageKey(UNREADABLE_REF))]);
    }, 30_000);

    it('leaves the room out of a member\'s own list when its own row does not decode', async () => {
        await putRow(GROUPS_NAMESPACE, groupStateGroupStorageKey(UNREADABLE_REF), '{"kind":"room"}');
        collectWarnings();

        expect(toGroupIds(await listForOwner())).toEqual([READABLE_REF.groupId]);
    }, 30_000);

    it('still fails a read of that room alone', async () => {
        await seedWrongMemberCount();

        await expect(fixture.repository.readSnapshot(UNREADABLE_REF)).rejects.toMatchObject({
            code: 'group-state-repository-invariant-corruption'
        });
        await expect(createCurrentSnapshots().readSnapshot(UNREADABLE_REF)).rejects.toMatchObject({
            code: 'group-state-repository-invariant-corruption'
        });
    }, 30_000);
});

function collectWarnings(): readonly string[] {
    const lines: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((line: string) => {
        lines.push(line);
    });
    return lines;
}

async function seedWrongMemberCount(): Promise<void> {
    const stored = (await fixture.repository.findGroupEntry(UNREADABLE_REF))!;
    await fixture.repository.updateGroup({ ...stored.value, activeMemberCount: 7 }, stored.entry.revision);
}

async function seedUnreadableMember(): Promise<void> {
    await putRow(MEMBERS_NAMESPACE, groupStateMemberStorageKey({ ...UNREADABLE_REF, principalId: 'second' }), '{}');
}

async function putRow(namespace: string, key: string, value: string): Promise<void> {
    await fixture.runtime.upsert({ namespace, key, value, expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP });
}

function createCurrentSnapshots(): GroupStateCurrentSnapshotCache {
    return new GroupStateCurrentSnapshotCache({
        repository: fixture.repository,
        versionReader: fixture.runtime,
        nowEpochMs: Date.now,
        maxEntries: 10
    });
}

async function listForOwner() {
    return (await fixture.repository.readSnapshotListForPrincipal(SCOPE, 'owner', createCurrentSnapshots())).snapshots;
}

function toGroupIds(snapshots: Awaited<ReturnType<RetentionDatabaseFixture['repository']['listSnapshots']>>): readonly string[] {
    return snapshots.map(({ group }) => group.groupId);
}
