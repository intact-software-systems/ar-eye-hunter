import { GroupStateRepositoryInvariantCorruptionError } from '@shared-server/rallar-system/group-state/persistence/group-state-persistence-contracts.ts';
import type { GroupStateSnapshotRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-snapshot-repository.ts';
import type { CachedGroupStateServicePrincipalGroups } from '@shared-server/rallar-system/group-state/snapshot/cached-group-state-service.ts';
import type { GroupStateCurrentSnapshotCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-current-snapshot-cache.ts';
import { createPrincipalGroupList } from '@shared-server/rallar-system/group-state/snapshot/principal-group-list.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

/**
 * Current snapshots for a runtime-state store without a row-version reader, as the in-memory fakes are: nothing is kept,
 * and each group is read from current authority, one read per group. A group that cannot be read is undefined.
 */
export function createTestCurrentGroupSnapshots(
    repository: Pick<GroupStateSnapshotRepository, 'readSnapshot'>
): Pick<GroupStateCurrentSnapshotCache, 'readSnapshots'> {
    return {
        readSnapshots: async (refs) => ({
            snapshots: await Promise.all(refs.map(async (ref) => await readUnlessUnreadable(repository, ref))),
            probes: 0,
            reads: refs.length
        })
    };
}

async function readUnlessUnreadable(
    repository: Pick<GroupStateSnapshotRepository, 'readSnapshot'>,
    ref: GroupRef
): Promise<GroupSnapshot | undefined> {
    try {
        return await repository.readSnapshot(ref);
    }
    catch (error) {
        if (error instanceof GroupStateRepositoryInvariantCorruptionError) {
            return undefined;
        }
        throw error;
    }
}

/** The production principal group list over a store without a row-version reader. */
export function createTestPrincipalGroupList(
    repository: Pick<GroupStateSnapshotRepository, 'readSnapshot' | 'readSnapshotListForPrincipal'>
): CachedGroupStateServicePrincipalGroups {
    return createPrincipalGroupList({
        repository,
        currentSnapshots: createTestCurrentGroupSnapshots(repository),
        timing: undefined,
        serviceId: 'test-principal-group-list'
    });
}
