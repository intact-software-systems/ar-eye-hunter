import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { PSqlAdminStateReader } from '@shared-server/rallar-system/admin-operations/postgres/p-sql-admin-state-reader.ts';
import { ReadAdminRoomDirectory } from '@shared-server/rallar-system/admin-operations/rooms/read-admin-room-directory.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { GROUPS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { readGroupStateMemberships } from '@shared-server/rallar-system/group-state/persistence/membership/read-group-state-memberships.ts';
import { GroupStateCurrentSnapshotCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-current-snapshot-cache.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef, GroupScope } from '@shared/api/group-types.ts';

import {
    commitRetention,
    createRetentionDatabaseFixture,
    RETENTION_REF,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from '../retention/group-retention-database-fixture.ts';

const SCOPE: GroupScope = { applicationId: RETENTION_REF.applicationId, workspaceId: RETENTION_REF.workspaceId };
const OTHER_SCOPE: GroupScope = { ...SCOPE, workspaceId: 'other-workspace' };
const ROOM_REF = { ...SCOPE, groupId: 'current-room' };
const RETIRED_REF = { ...SCOPE, groupId: 'a-retired-room' };
const OTHER_RETIRED_REF = { ...OTHER_SCOPE, groupId: 'retired-room' };
const YEAR_MS = 31_536_000_000;
const ALL_REFS = [RETIRED_REF, ROOM_REF, OTHER_RETIRED_REF];
const ADMIN_SESSION: AuthSession = {
    clientId: 'admin',
    username: 'admin',
    accessToken: 'token',
    sessionId: 'admin-session',
    expiresAtEpochMs: Number.MAX_SAFE_INTEGER
};

let fixture: RetentionDatabaseFixture;
beforeAll(async () => {
    fixture = await createRetentionDatabaseFixture();
    await seedRetentionRoom(fixture, ROOM_REF);
    await seedRetiredName(RETIRED_REF);
    await seedRetiredName(OTHER_RETIRED_REF);
}, 60_000);
afterAll(async () => {
    await fixture.storage.close();
});

let warnings: string[];
beforeEach(() => {
    vi.restoreAllMocks();
    warnings = [];
    vi.spyOn(console, 'warn').mockImplementation((line: string) => {
        warnings.push(line);
    });
});

describe('a read of many rooms and the retired names among them', () => {
    it.each<readonly [string, (scope: GroupScope) => Promise<readonly string[]>]>([
        ['all snapshots', async (scope) => toIds((await fixture.repository.listSnapshots(scope)).map(({ group }) => group))],
        ['a page of snapshots', async (scope) => toIds((await fixture.repository.listSnapshotsPage(scope, { limit: 10 })).snapshots.map(({ group }) => group))],
        ['the rooms of a scope', async (scope) => toIds(await fixture.repository.listGroups(scope))],
        ['a member\'s own list', readOwnList],
        ['the operator directory', readOperatorDirectory]
    ])('passes over them in %s', async (_label, readIds) => {
        expect(await readIds(SCOPE)).toEqual([ROOM_REF.groupId]);
        expect(await readIds(OTHER_SCOPE)).toEqual([]);
        expect(warnings).toEqual([]);
    });

    it('counts only the current rooms for an operator, in every scope and in one', async () => {
        const state = new PSqlAdminStateReader(fixture.storage.sql, { nowEpochMs: () => fixture.nowEpochMs });

        expect((await state.run({ adminSession: ADMIN_SESSION })).groups.activeGroups).toBe(1);
        expect((await state.run({ adminSession: ADMIN_SESSION, scope: SCOPE })).groups.activeGroups).toBe(1);
        expect((await state.run({ adminSession: ADMIN_SESSION, scope: OTHER_SCOPE })).groups.activeGroups).toBe(0);
    });

    it('still refuses an operator a count over a retired name that is damaged', async () => {
        const entry = (await fixture.runtime.findEntry(GROUPS_NAMESPACE, groupStateGroupStorageKey(OTHER_RETIRED_REF)))!;
        const damaged = { ...JSON.parse(entry.value), deletedAtEpochMs: 'yesterday' };
        const state = new PSqlAdminStateReader(fixture.storage.sql, { nowEpochMs: () => fixture.nowEpochMs });
        await fixture.runtime.upsert({ namespace: GROUPS_NAMESPACE, ...entry, value: JSON.stringify(damaged) });

        try {
            await expect(state.run({ adminSession: ADMIN_SESSION })).rejects.toThrow();
        }
        finally {
            await fixture.runtime.upsert({ namespace: GROUPS_NAMESPACE, ...entry });
        }
    });

    it('passes over them in the scans and batches that name no scope', async () => {
        expect(toIds((await fixture.repository.listGroupsPage({ limit: 10 })).groups)).toEqual([ROOM_REF.groupId]);
        expect(await fixture.repository.listPurgeDueGroups(Date.now() + YEAR_MS, 10)).toEqual([]);
        const memberships = await readGroupStateMemberships(fixture.runtime, ALL_REFS, Date.now());
        expect(memberships.map((membership) => membership?.group.groupId)).toEqual([undefined, ROOM_REF.groupId, undefined]);
        const snapshots = await createCurrentSnapshots().readSnapshots(ALL_REFS);
        expect(JSON.stringify(snapshots)).not.toContain('"kind":"retired-group"');
        expect(warnings).toEqual([]);
    });
});

async function seedRetiredName(ref: GroupRef): Promise<void> {
    await seedRetentionRoom(fixture, ref);
    const stored = (await fixture.repository.findGroupEntry(ref))!;
    await fixture.repository.updateGroup({
        ...stored.value,
        status: 'archived',
        archived: { ...stored.value.updated, atEpochMs: 1 },
        deleted: null
    }, stored.entry.revision);
    const ingress = fixture.retention.capture({ groupRef: ref, requestId: `retire-${ref.groupId}`, observedAtEpochMs: fixture.nowEpochMs });
    const read = await fixture.retention.read(ingress, { attemptCount: 1, traceId: 'trace-retired-name' });
    await commitRetention(fixture, fixture.retention.compute(read));
    expect((await fixture.repository.readGroupEntry(ref)).retiredGroup).toMatchObject(ref);
}

function createCurrentSnapshots(): GroupStateCurrentSnapshotCache {
    return new GroupStateCurrentSnapshotCache({
        repository: fixture.repository,
        versionReader: fixture.runtime,
        nowEpochMs: Date.now,
        maxEntries: 10
    });
}

async function readOwnList(scope: GroupScope): Promise<readonly string[]> {
    const list = await fixture.repository.readSnapshotListForPrincipal(scope, 'owner', createCurrentSnapshots());
    return toIds(list.snapshots.map(({ group }) => group));
}

async function readOperatorDirectory(scope: GroupScope): Promise<readonly string[]> {
    const directory = new ReadAdminRoomDirectory({ repository: fixture.runtime, nowEpochMs: Date.now });
    const page = await directory.read({ scope, limit: 10, afterGroupId: null });
    expect(page.completeness).toBe('complete');
    return page.entries.map((entry) => entry.status === 'valid' ? entry.room.roomRef.groupId : `invalid:${entry.roomRef.groupId}`);
}

function toIds(groups: readonly GroupRef[]): readonly string[] {
    return groups.map(({ groupId }) => groupId);
}
