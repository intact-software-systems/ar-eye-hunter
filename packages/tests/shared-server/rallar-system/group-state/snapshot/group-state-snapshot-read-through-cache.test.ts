import {
    describe,
    expect,
    it
} from 'vitest';

import { type GroupSnapshotPageOptions } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { GroupPresenceSummaryWork } from '@shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts';
import { createCachedGroupStateService } from '@shared-server/rallar-system/group-state/snapshot/cached-group-state-service.ts';
import { createGroupStateSnapshotReadThroughCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-snapshot-read-through-cache.ts';
import { requireConditionalWrite } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { createTestPrincipalGroupList } from '@shared-test/shared-server/create-test-principal-group-list.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import type {
    GroupPresenceSummary,
    GroupRef,
    GroupScope,
    GroupSnapshot,
    GroupStateCausalRevision
} from '@shared/api/group-types.ts';
import type { GroupPresenceSummaryWorkData } from '@shared/queuebox/GroupPresenceSummaryEntryContract.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { configureTestCacheRepositories } from '../../../../configure-test-cache-repositories.ts';
import { FakeRuntimeStateRepository } from '../../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { createGroupStateServiceFixture } from '../../state-sync/create-group-state-service-fixture.ts';
import { readSummaryWork, toSummaryExpansion } from '../presence/group-presence-test-runtime.ts';
import { createGroupSnapshot } from './group-state-snapshot-test-fixtures.ts';

interface CacheConvergenceCommandConstruction {
    readonly groupRef: GroupRef;
    readonly snapshotVersion: number;
    readonly acceptedCausalRevision: GroupStateCausalRevision;
}

describe('GroupStateSnapshotReadThroughCache', () => {
    it('serves the stored later leases when the leases it holds at the same revision have ended', async () => {
        configureTestCacheRepositories();
        let now = 1_000;
        const snapshotAt = (expiresAtEpochMs: number): GroupSnapshot => {
            const snapshot = createGroupSnapshot(1, ['session-a']);
            return {
                ...snapshot,
                activeSessions: snapshot.activeSessions.map((session) => ({ ...session, lastHeartbeatAtEpochMs: now, expiresAtEpochMs }))
            };
        };
        const cache = createGroupStateSnapshotReadThroughCache({
            groupsRepository: { readSnapshot: async () => snapshotAt(now + 11_000) },
            now: () => now
        });
        const first = await cache.findOrLoadByRef(snapshotAt(0).group);
        expect(first?.activeSessions[0]?.expiresAtEpochMs).toBe(12_000);

        now = 13_000;
        const renewed = await cache.findOrLoadByRef(snapshotAt(0).group);
        expect(renewed?.activeSessions[0]?.expiresAtEpochMs).toBe(24_000);
        expect(cache.findByRef(snapshotAt(0).group)).toEqual(renewed);
    });

    it('does not answer a loaded room older than the one it holds, though the leases it holds have ended', async () => {
        configureTestCacheRepositories();
        const now = 20_000;
        const snapshotAt = (version: number, expiresAtEpochMs: number): GroupSnapshot => {
            const snapshot = createGroupSnapshot(version, ['session-a']);
            return {
                ...snapshot,
                activeSessions: snapshot.activeSessions.map((session) => ({ ...session, expiresAtEpochMs }))
            };
        };
        const cache = createGroupStateSnapshotReadThroughCache({
            groupsRepository: { readSnapshot: async () => snapshotAt(4, now + 11_000) },
            now: () => now
        });
        const held = snapshotAt(5, now - 1);
        cache.observe(held);

        expect(await cache.findOrLoadByRef(held.group)).toBeUndefined();
        expect(await cache.refreshByRef(held.group)).toEqual(held);
    });

    it('hydrates and refreshes by durable state revision', async () => {
        configureTestCacheRepositories();
        const repository = createTestGroupStateRepository(new FakeRuntimeStateRepository());
        const cache = createGroupStateSnapshotReadThroughCache({
            groupsRepository: repository
        });
        const first = createGroupSnapshot(1, ['session-a']);
        const second = createGroupSnapshot(2, ['session-a', 'session-b']);

        await putGroupSnapshot(repository, first);
        await expect(cache.findOrLoadByRef(first.group)).resolves.toEqual(first);

        await putGroupSnapshot(repository, second);
        await expect(
            cache.findOrLoadByRef(second.group, {
                minCausalRevision: { groupRevision: 2, presenceRevision: 2 }
            })
        ).resolves.toEqual(second);
    });

    it('observes revisions monotonically and rejects equal-revision conflicts', () => {
        configureTestCacheRepositories();
        const repository = createTestGroupStateRepository(new FakeRuntimeStateRepository());
        const cache = createGroupStateSnapshotReadThroughCache({
            groupsRepository: repository
        });
        const revisionTwo = createGroupSnapshot(2, ['session-new', 'session-other']);
        const revisionOne = createGroupSnapshot(1, ['session-stale']);
        const incomparable = createGroupSnapshot(3, ['session-new']);

        expect(cache.observe(revisionTwo)).toBe('inserted');
        expect(cache.observe(revisionOne)).toBe('stale');
        expect(
            cache.observe(incomparable)
        ).toBe('incomparable');
        expect(cache.observe(revisionTwo)).toBe('duplicate');
        expect(() =>
            cache.observe({
                ...revisionTwo,
                onlineMemberCount: 0
            })
        ).toThrow('Group snapshot revision conflict');
        expect(cache.peek(revisionTwo.group)).toEqual(revisionTwo);
    });

    it('keeps tuple-preserving liveness projections outside the monotonic summary cache', async () => {
        configureTestCacheRepositories();
        const runtime = new FakeRuntimeStateRepository();
        const repository = createTestGroupStateRepository(runtime);
        const cache = createGroupStateSnapshotReadThroughCache({
            groupsRepository: repository,
            now: () => 2_000
        });
        const live = createGroupSnapshot(1, ['session-a']);
        await putGroupSnapshot(repository, live);
        const ref = live.group;
        const primed = await cache.findOrLoadByRef(ref);
        expect(primed?.activeSessions).toHaveLength(1);
        if (!primed) {
            throw new Error('Expected primed snapshot');
        }

        const durable = {
            ...createGroupStateServiceFixture(),
            readSnapshot: (groupRef: GroupRef) => repository.readSnapshot(groupRef),
            listSnapshots: (scope: GroupScope) => repository.listSnapshots(scope),
            listSnapshotsPage: (scope: GroupScope, options: GroupSnapshotPageOptions) => repository.listSnapshotsPage(scope, options)
        };
        const service = createCachedGroupStateService({
            durable,
            cache: {
                findOrLoadByRef: (groupRef, options) => cache.findOrLoadByRef(groupRef, options),
                observe: (snapshot) => cache.observe(snapshot)
            },
            current: durable,
            principalGroups: createTestPrincipalGroupList(repository)
        });

        const stored = await repository.findPresenceEntry({
            ...ref,
            sessionId: 'session-a'
        });
        if (!stored) {
            throw new Error('Expected persisted session');
        }
        requireConditionalWrite(
            await repository.updatePresence(
                {
                    ...stored.value,
                    status: 'disconnected',
                    disconnectedAtEpochMs: 2_000,
                    disconnectReason: 'client-disconnect'
                },
                stored.entry.revision
            )
        );
        const disconnected = await repository.findPresenceSession({
            ...ref,
            sessionId: 'session-a'
        });
        expect(disconnected?.disconnectedAtEpochMs).toBe(2_000);

        const [listOutcome] = await Promise.allSettled([service.listSnapshots(ref)]);
        const [pageOutcome] = await Promise.allSettled([service.listSnapshotsPage(ref, { limit: 10 })]);

        expect({
            list: listOutcome.status,
            page: pageOutcome.status
        }).toEqual({
            list: 'fulfilled',
            page: 'fulfilled'
        });
        if (listOutcome.status !== 'fulfilled' || pageOutcome.status !== 'fulfilled') {
            throw new Error('Expected tuple-preserving projections to return');
        }
        expect(listOutcome.value[0]?.activeSessions).toEqual([]);
        expect(pageOutcome.value.snapshots[0]?.activeSessions).toEqual([]);
        expect(cache.peek(ref)).toEqual(primed);
        await expect(service.readCurrentSnapshot(ref)).resolves.toMatchObject({
            activeSessions: [],
            onlineMemberCount: 0
        });

        await convergePresenceSummaryForCacheTest(runtime, repository, ref);
        const converged = await cache.refreshByRef(ref);
        expect(converged?.activeSessions).toEqual([]);
        expect(converged?.causalRevision.presenceRevision).toBeGreaterThan(
            primed.causalRevision.presenceRevision
        );
        expect(cache.peek(ref)).toEqual(converged);
    });

    it('evicts only identities that have not advanced in either cache layer', async () => {
        configureTestCacheRepositories();
        const repository = createTestGroupStateRepository(new FakeRuntimeStateRepository());
        const cache = createGroupStateSnapshotReadThroughCache({
            groupsRepository: repository
        });
        const first = createGroupSnapshot(1, ['session-a']);
        const newer = createGroupSnapshot(2, ['session-a', 'session-b']);
        await putGroupSnapshot(repository, first);
        const loaded = await cache.findOrLoadByRef(first.group);
        if (!loaded) {
            throw new Error('Expected loaded group snapshot');
        }

        expect(cache.observe(newer)).toBe('advanced');
        expect(cache.evictIfUnchanged(loaded.group, loaded)).toBe(true);
        expect(cache.peek(newer.group)).toBe(newer);

        expect(cache.evictIfUnchanged(newer.group, newer)).toBe(true);
        expect(cache.peek(newer.group)).toBeUndefined();
    });
});

async function convergePresenceSummaryForCacheTest(
    runtime: FakeRuntimeStateRepository,
    repository: GroupStateRepository,
    ref: GroupRef
): Promise<void> {
    const groupRef: GroupRef = {
        applicationId: ref.applicationId,
        workspaceId: ref.workspaceId,
        groupId: ref.groupId
    };
    const group = await repository.findGroupEntry(groupRef);
    const current = await repository.findPresenceSummaryEntry(groupRef);
    if (!group) {
        throw new Error('Expected stored group');
    }
    const acceptedCausalRevision = {
        groupRevision: group.value.snapshotVersion,
        presenceRevision: current?.value.causalRevision.presenceRevision ?? 0
    };
    const command = createCacheConvergenceCommand({
        groupRef,
        snapshotVersion: group.value.snapshotVersion,
        acceptedCausalRevision
    });
    const work = new GroupPresenceSummaryWork({
        outboxQueueReader: new OutboxQueueReader(new InMemoryQueueBox()),
        recomputeDebounceMs: 0,
        recomputeMaxWaitMs: 0,
        runtimeRepository: runtime,
        now: () => 2_001,
        serviceId: 'cache-convergence-test',
        senderPeerId: 'ws-server'
    });
    const read = await readSummaryWork(work, command, 2_001);
    const expansion = toSummaryExpansion(command, read);
    const computed = work.compute(expansion);
    expect(work.validate(expansion, computed)).toEqual([]);
    await runtime.begin(async (transaction) => {
        if (computed.summary.outcome === 'no-op') {
            return;
        }
        const transactionRepository = createTestGroupStateRepository(
            transaction,
            runtime.groupStateEventStore
        );
        const expectedRevision = computed.summary.expectedRevision;
        if (computed.summary.operation === 'insert') {
            requireConditionalWrite(await transactionRepository.insertPresenceSummary(computed.summary.summary));
            return;
        }
        if (expectedRevision === null) {
            throw new Error('Expected a prior revision for presence summary update');
        }
        requireConditionalWrite(await transactionRepository.updatePresenceSummary(computed.summary.summary, expectedRevision));
    });
}

function createCacheConvergenceCommand(
    construction: CacheConvergenceCommandConstruction
): GroupPresenceSummaryWorkData {
    const { groupRef, snapshotVersion, acceptedCausalRevision } = construction;

    return {
        effectKind: 'group-presence-summary',
        aggregateRef: groupRef,
        commandId: 'cache-convergence-delivery',
        createdAtEpochMs: 2_000,
        expireAtEpochMs: 253_402_300_799_999,
        acceptedCausalRevision,
        event: {
            applicationId: groupRef.applicationId,
            workspaceId: groupRef.workspaceId,
            groupId: groupRef.groupId,
            eventId: 'cache-convergence-event',
            eventType: 'session-disconnected',
            snapshotVersion,
            causalRevision: acceptedCausalRevision,
            occurredAtEpochMs: 2_000,
            actor: { kind: 'service', serviceId: 'cache-convergence-test' },
            reason: 'client-disconnect',
            traceId: null,
            requestId: 'cache-convergence-delivery',
            payload: {}
        }
    };
}

async function putGroupSnapshot(
    repository: GroupStateRepository,
    snapshot: GroupSnapshot
): Promise<void> {
    await repository.putGroup(snapshot.group);
    await Promise.all(snapshot.members.map((member) => repository.putMember(member)));
    await Promise.all(
        snapshot.activeSessions.map((session) => repository.putPresenceSession(session))
    );
    const group = await repository.findGroupEntry(snapshot.group);
    if (!group) {
        throw new Error('Expected persisted group');
    }
    const current = await repository.findPresenceSummaryEntry(snapshot.group);
    const presenceRevision = (current?.value.causalRevision.presenceRevision ?? 0) + 1;
    const summary: GroupPresenceSummary = {
        applicationId: snapshot.group.applicationId,
        workspaceId: snapshot.group.workspaceId,
        groupId: snapshot.group.groupId,
        causalRevision: {
            groupRevision: group.value.snapshotVersion,
            presenceRevision
        },
        activePrincipalIds: snapshot.activeSessions.map((session) => session.principalId),
        activeSessionIds: snapshot.activeSessions.map((session) => session.sessionId),
        activeSessions: snapshot.activeSessions,
        activePrincipalCount: snapshot.activeSessions.length,
        activeSessionCount: snapshot.activeSessions.length,
        computedAtEpochMs: snapshot.group.updated.atEpochMs
    };
    if (current) {
        await repository.updatePresenceSummary(summary, current.entry.revision);
    }
    else {
        await repository.insertPresenceSummary(summary);
    }
}
