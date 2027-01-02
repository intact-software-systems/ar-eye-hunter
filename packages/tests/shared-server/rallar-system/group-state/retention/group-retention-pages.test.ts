import { afterEach, describe, expect, it, vi } from 'vitest';

import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { GROUPS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import { createRetentionDatabaseFixture, RETENTION_REF, seedRetentionRoom, type RetentionDatabaseFixture } from './group-retention-database-fixture.ts';

let fixture: RetentionDatabaseFixture | undefined;
afterEach(async () => {
    vi.restoreAllMocks();
    await fixture?.storage.close();
    fixture = undefined;
});

describe('bounded retention repository pages', () => {
    it('visits canonical keys across scopes, a room past its purge time included', async () => {
        fixture = await createRetentionDatabaseFixture();
        await seedRetentionRoom(fixture);
        const group = await fixture.repository.findGroup(RETENTION_REF);
        if (!group) {
            throw new Error('Expected the seeded room');
        }
        const other = { ...group, applicationId: 'z:app', workspaceId: '%workspace', groupId: 'same:room' };
        await fixture.repository.insertGroup(other);
        const purged = { ...group, applicationId: 'aaa' };
        const purgedKey = groupStateGroupStorageKey(purged);
        await fixture.runtime.upsert({
            namespace: GROUPS_NAMESPACE,
            key: purgedKey,
            value: JSON.stringify(purged),
            expireAtTimestamp: Date.now() - 1_000
        });

        const expired = await fixture.repository.listGroupsPage({ limit: 1 });
        expect(expired).toEqual({ groups: [purged], nextKey: purgedKey });
        const first = await fixture.repository.listGroupsPage({ limit: 1, afterKey: expired.nextKey ?? undefined });
        expect(first).toEqual({ groups: [group], nextKey: groupStateGroupStorageKey(group) });
        const second = await fixture.repository.listGroupsPage({ limit: 1, afterKey: first.nextKey ?? undefined });
        expect(second).toEqual({ groups: [other], nextKey: groupStateGroupStorageKey(other) });
        expect(await fixture.repository.listGroupsPage({ limit: 1, afterKey: second.nextKey ?? undefined }))
            .toEqual({ groups: [], nextKey: null });
        await expect(fixture.repository.listGroupsPage({ limit: 501 })).rejects.toThrow(/page limit/);
    }, 30_000);

    it.each(['applicationId', 'workspaceId', 'groupId'] as const)('passes over a stored value with the wrong %s', async (field) => {
        fixture = await createRetentionDatabaseFixture();
        await seedRetentionRoom(fixture);
        const group = await fixture.repository.findGroup(RETENTION_REF);
        await fixture.runtime.upsert(
            {
                namespace: GROUPS_NAMESPACE,
                key: groupStateGroupStorageKey(RETENTION_REF),
                value: JSON.stringify({ ...group, [field]: 'wrong-slot' }),
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
            }
        );

        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        expect(await fixture.repository.listGroupsPage({ limit: 100 })).toEqual({ groups: [], nextKey: null });
    }, 30_000);

    it('passes over a noncanonical physical key', async () => {
        fixture = await createRetentionDatabaseFixture();
        await seedRetentionRoom(fixture);
        const group = await fixture.repository.findGroup(RETENTION_REF);
        await fixture.runtime.upsert(
            {
                namespace: GROUPS_NAMESPACE,
                key: 'app=%72etention-app:ws=retention-workspace:group=temporary-room',
                value: JSON.stringify(group),
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
            }
        );

        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        expect(await fixture.repository.listGroupsPage({ limit: 100 })).toEqual({ groups: [group], nextKey: null });
    }, 30_000);
});
