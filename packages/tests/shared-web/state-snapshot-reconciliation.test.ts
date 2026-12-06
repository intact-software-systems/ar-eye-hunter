import {
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import * as clientCoMemberViews from '@shared-web/browser/state-cache/client-co-member-views-repository.ts';
import { captureStateSnapshotCollectionObservations, reconcileCompleteStateSnapshotCollections } from '@shared-web/browser/state-read/reconciliation.ts';
import { toClientCoMemberView } from '@shared/api/client-types.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import * as clientSnapshots from '@shared/repository/client-state-snapshots-repository.ts';
import * as groupSnapshots from '@shared/repository/group-state-snapshots-repository.ts';

import { configureTestCacheRepositories } from '../configure-test-cache-repositories.ts';
import { createClientSnapshotFixture, createGroupSnapshotFixture } from './authoritative-group-fixtures.ts';

const scope = { applicationId: 'app-1', workspaceId: 'workspace-1' };

describe('browser complete snapshot reconciliation', () => {
    beforeEach(() => configureTestCacheRepositories());

    it('removes authoritative omissions only when the captured identity is unchanged', () => {
        const oldClient = createClientSnapshotFixture({ ...scope, principalId: 'alice' });
        const oldGroup = createGroupSnapshotFixture({ ...scope, groupId: 'room-1', sessionIds: [] });
        clientSnapshots.setClientStateSnapshots([oldClient]);
        groupSnapshots.setGroupStateSnapshots([oldGroup]);
        const observations = captureStateSnapshotCollectionObservations(scope);

        const newerClient = { ...oldClient, stateRevision: 2 };
        const newerGroup: GroupSnapshot = {
            ...oldGroup,
            group: { ...oldGroup.group, snapshotVersion: 2 },
            causalRevision: { groupRevision: 2, presenceRevision: 0 }
        };
        clientSnapshots.setClientStateSnapshots([newerClient]);
        groupSnapshots.setGroupStateSnapshots([newerGroup]);

        reconcileCompleteStateSnapshotCollections(observations, [], []);

        expect(clientSnapshots.findClientStateSnapshotByRef(oldClient.principal)).toBe(newerClient);
        expect(groupSnapshots.findGroupStateSnapshotByRef(oldGroup.group)).toBe(newerGroup);
    });

    it('physically removes unchanged omissions and allows delayed stale publication to reinsert', () => {
        const observed = createGroupSnapshotFixture({ ...scope, groupId: 'room-1', sessionIds: [] });
        groupSnapshots.setGroupStateSnapshots([observed]);

        reconcileCompleteStateSnapshotCollections(
            captureStateSnapshotCollectionObservations(scope),
            [],
            []
        );
        expect(groupSnapshots.findGroupStateSnapshotByRef(observed.group)).toBeUndefined();

        groupSnapshots.setGroupStateSnapshots([observed]);
        expect(groupSnapshots.findGroupStateSnapshotByRef(observed.group)).toBe(observed);
    });

    it('removes a co-member view the complete client collection omits and keeps one it lists', () => {
        const omitted = toClientCoMemberView(createClientSnapshotFixture({ ...scope, principalId: 'bob' }));
        const listed = createClientSnapshotFixture({ ...scope, principalId: 'carol' });
        clientCoMemberViews.setClientCoMemberViews([omitted, toClientCoMemberView(listed)]);

        reconcileCompleteStateSnapshotCollections(captureStateSnapshotCollectionObservations(scope), [listed], []);

        expect(clientCoMemberViews.getAllClientCoMemberViews()).toEqual([toClientCoMemberView(listed)]);
    });
});
