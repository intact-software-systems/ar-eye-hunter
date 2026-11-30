import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { readGroupStateMembershipsForPrincipal } from '@shared-server/rallar-system/group-state/persistence/read-group-state-snapshots-for-principal.ts';
import { GroupStateMembershipCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-membership-cache.ts';
import { InMemoryGroupStateEventStore } from '@shared-server/rallar-system/state-events/in-memory-group-state-event-store.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { RuntimeStateReadBatchSelector } from '@shared-server/runtime-state/read-batch/runtime-state-read-batch.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { createApiV1TestPGliteDatabaseLifecycle } from './api-v1-test-pglite-database.ts';
import {
    activeMemberFixture,
    groupFixture,
    presenceSessionFixture
} from './pglite-state-mutation-test-runtime.ts';

const REF: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'membership-room' };
const SESSION_EXPIRES_AT_EPOCH_MS = Date.parse('2999-01-01T00:00:00.000Z');

interface SeededCache {
    readonly runtime: MembershipReadRuntime;
    readonly repository: GroupStateRepository;
    readonly cache: GroupStateMembershipCache;
    /** Database statements issued since the previous call. */
    readonly takeStatements: () => number;
    readonly setNow: (epochMs: number) => void;
    readonly close: () => Promise<void>;
}

class MembershipReadRuntime extends PSqlRuntimeStateRepository {
    versionedValueReads = 0;
    selectedNamespaces = new Set<string>();
    failNextVersionedRead: Error | undefined;

    override async readRuntimeStateBatchVersions(selectorGroups: readonly (readonly RuntimeStateReadBatchSelector[])[]) {
        selectorGroups.flat().forEach((selector) => this.selectedNamespaces.add(selector.namespace));
        return await super.readRuntimeStateBatchVersions(selectorGroups);
    }

    override async readRuntimeStateBatchWithVersion(selectors: readonly RuntimeStateReadBatchSelector[]) {
        this.versionedValueReads += 1;
        selectors.forEach((selector) => this.selectedNamespaces.add(selector.namespace));
        const failure = this.failNextVersionedRead;
        if (failure !== undefined) {
            this.failNextVersionedRead = undefined;
            throw failure;
        }
        return await super.readRuntimeStateBatchWithVersion(selectors);
    }
}

test('a first read is one versioned read of the group and member rows, and a read of the unchanged rows one probe', async () => {
    const seeded = await seedCache();
    try {
        seeded.takeStatements();
        const first = await seeded.cache.readMemberships([REF]);
        assert.deepEqual({ probes: first.probes, reads: first.reads }, { probes: 0, reads: 1 });
        assert.equal(seeded.takeStatements(), 1);
        assert.deepEqual(first.values[0]?.members.map((member) => member.principalId), ['alice']);

        const second = await seeded.cache.readMemberships([REF]);

        assert.deepEqual({ probes: second.probes, reads: second.reads }, { probes: 1, reads: 0 });
        assert.equal(seeded.takeStatements(), 1);
        assert.equal(second.values[0], first.values[0]);
        assert.deepEqual([...seeded.runtime.selectedNamespaces].sort(), ['group-state:groups', 'group-state:members']);
    }
    finally {
        await seeded.close();
    }
});

test('a presence-session write leaves the kept membership: the next read is one probe and no versioned read', async () => {
    const seeded = await seedCache();
    try {
        await seeded.cache.readMemberships([REF]);
        await seeded.repository.putPresenceSession({ ...presenceSessionFixture(REF, SESSION_EXPIRES_AT_EPOCH_MS), lastHeartbeatAtEpochMs: 7 });
        await seeded.repository.removePresenceSession({ ...REF, sessionId: 'session-alice' });
        seeded.runtime.versionedValueReads = 0;
        seeded.takeStatements();

        const read = await seeded.cache.readMemberships([REF]);

        assert.deepEqual({ probes: read.probes, reads: read.reads }, { probes: 1, reads: 0 });
        assert.equal(seeded.runtime.versionedValueReads, 0);
        assert.equal(seeded.takeStatements(), 1);
    }
    finally {
        await seeded.close();
    }
});

test('a member write causes one versioned read of the written rows', async () => {
    const seeded = await seedCache();
    try {
        await seeded.cache.readMemberships([REF]);
        await seeded.repository.putMember({ ...activeMemberFixture(REF, 'alice', 'owner'), invitedByPrincipalId: 'nobody' });
        seeded.runtime.versionedValueReads = 0;

        const read = await seeded.cache.readMemberships([REF]);

        assert.equal(read.values[0]?.members[0]?.invitedByPrincipalId, 'nobody');
        assert.equal(seeded.runtime.versionedValueReads, 1);
        await seeded.cache.readMemberships([REF]);
        assert.equal(seeded.runtime.versionedValueReads, 1);
    }
    finally {
        await seeded.close();
    }
});

test('a group-row write, as a presence write that observes director succession makes, causes one versioned read', async () => {
    const seeded = await seedCache();
    try {
        await seeded.cache.readMemberships([REF]);
        const group = await seeded.repository.findGroup(REF);
        assert.ok(group);
        await seeded.repository.putPresenceSession({ ...presenceSessionFixture(REF, SESSION_EXPIRES_AT_EPOCH_MS), lastHeartbeatAtEpochMs: 9 });
        await seeded.repository.putGroup({
            ...group,
            snapshotVersion: group.snapshotVersion + 1,
            metadataVersion: group.metadataVersion + 1
        });
        seeded.runtime.versionedValueReads = 0;

        const read = await seeded.cache.readMemberships([REF]);

        assert.equal(read.values[0]?.group.snapshotVersion, group.snapshotVersion + 1);
        assert.equal(seeded.runtime.versionedValueReads, 1);
    }
    finally {
        await seeded.close();
    }
});

test('a group whose expiry passes on the cache clock is read again', async () => {
    const seeded = await seedCache();
    try {
        const group = await seeded.repository.findGroup(REF);
        assert.ok(group);
        const expiresAtEpochMs = Date.now() + 60_000;
        await seeded.repository.putGroup({ ...group, expiresAtEpochMs });
        await seeded.cache.readMemberships([REF]);
        await seeded.cache.readMemberships([REF]);
        seeded.runtime.versionedValueReads = 0;

        seeded.setNow(expiresAtEpochMs);
        const read = await seeded.cache.readMemberships([REF]);

        assert.equal(read.reads, 1);
        assert.equal(seeded.runtime.versionedValueReads, 1);
    }
    finally {
        await seeded.close();
    }
});

test('a failed read keeps nothing, and the next read is a fresh versioned read', async () => {
    const seeded = await seedCache();
    try {
        const failure = new Error('version reader unavailable');
        seeded.runtime.failNextVersionedRead = failure;

        await assert.rejects(seeded.cache.readMemberships([REF]), (error) => error === failure);

        assert.equal(seeded.cache.size(), 0);
        const read = await seeded.cache.readMemberships([REF]);
        assert.deepEqual({ probes: read.probes, reads: read.reads }, { probes: 0, reads: 1 });
        assert.equal(read.values[0]?.group.groupId, REF.groupId);
    }
    finally {
        await seeded.close();
    }
});

test('a removed group is kept as absent until a write moves its rows', async () => {
    const seeded = await seedCache();
    try {
        await seeded.repository.removeGroup(REF);
        assert.equal((await seeded.cache.readMemberships([REF])).values[0], undefined);
        seeded.runtime.versionedValueReads = 0;

        assert.equal((await seeded.cache.readMemberships([REF])).values[0], undefined);
        assert.equal(seeded.runtime.versionedValueReads, 0);
    }
    finally {
        await seeded.close();
    }
});

test('a principal list through the cache costs the two selections and one probe while presence writes land', async () => {
    const seeded = await seedCache();
    try {
        const scope = { applicationId: REF.applicationId, workspaceId: REF.workspaceId };
        const read = async () =>
            await readGroupStateMembershipsForPrincipal({
                repository: seeded.runtime,
                scope,
                principalId: 'alice',
                observedAtEpochMs: Date.now(),
                memberships: seeded.cache
            });
        await read();
        await seeded.repository.putPresenceSession({ ...presenceSessionFixture(REF, SESSION_EXPIRES_AT_EPOCH_MS), lastHeartbeatAtEpochMs: 11 });
        seeded.runtime.versionedValueReads = 0;
        seeded.takeStatements();

        const list = await read();

        assert.deepEqual(list.memberships.map((membership) => membership.group.groupId), [REF.groupId]);
        assert.equal(list.statements, 3);
        assert.equal(seeded.takeStatements(), 3);
        assert.equal(seeded.runtime.versionedValueReads, 0);
    }
    finally {
        await seeded.close();
    }
});

async function seedCache(): Promise<SeededCache> {
    const lifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    const runtime = new MembershipReadRuntime(lifecycle.database);
    const repository = new GroupStateRepository(runtime, new InMemoryGroupStateEventStore());
    await repository.putGroup(groupFixture(REF, 'Membership room'));
    await repository.putMember(activeMemberFixture(REF, 'alice', 'owner'));
    await repository.putPresenceSession(presenceSessionFixture(REF, SESSION_EXPIRES_AT_EPOCH_MS));
    let nowEpochMs = Date.now();
    let statementsSeen = lifecycle.database.getExecutorCounters?.()?.statements ?? 0;
    const cache = new GroupStateMembershipCache({
        versionReader: runtime,
        nowEpochMs: () => nowEpochMs,
        maxEntries: 8
    });
    return {
        runtime,
        repository,
        cache,
        takeStatements: () => {
            const statements = lifecycle.database.getExecutorCounters?.()?.statements ?? 0;
            const taken = statements - statementsSeen;
            statementsSeen = statements;
            return taken;
        },
        setNow: (epochMs) => {
            nowEpochMs = epochMs;
        },
        close: async () => await lifecycle.close()
    };
}
