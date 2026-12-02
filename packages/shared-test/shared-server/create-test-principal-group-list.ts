import type { GroupStateSnapshotRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-snapshot-repository.ts';
import type { CachedGroupStateServicePrincipalGroups } from '@shared-server/rallar-system/group-state/snapshot/cached-group-state-service.ts';
import type { GroupStateCurrentSnapshotCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-current-snapshot-cache.ts';
import { createPrincipalGroupList } from '@shared-server/rallar-system/group-state/snapshot/principal-group-list.ts';

/**
 * Current snapshots for a runtime-state store without a row-version reader, as the in-memory fakes are: nothing is kept,
 * and each group is read from current authority, one read per group.
 */
export function createTestCurrentGroupSnapshots(
    repository: Pick<GroupStateSnapshotRepository, 'readSnapshot'>
): Pick<GroupStateCurrentSnapshotCache, 'readSnapshots'> {
    return {
        readSnapshots: async (refs) => ({
            snapshots: await Promise.all(refs.map(async (ref) => await repository.readSnapshot(ref))),
            probes: 0,
            reads: refs.length
        })
    };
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
