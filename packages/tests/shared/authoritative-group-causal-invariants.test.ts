import {
    describe,
    expect,
    it
} from 'vitest';

import { validateAuthoritativeGroupSnapshot } from '@shared/api/authoritative-state-validation.ts';

import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

describe('authoritative group causal invariants', () => {
    it.each(
        [
            ['snapshotVersion', /snapshotVersion.*causalRevision\.groupRevision/u],
            ['presenceVersion', /presenceVersion.*causalRevision\.presenceRevision/u]
        ] as const
    )('identifies a mismatched group %s and its causal revision', (field, diagnostic) => {
        const snapshot = createGroupSnapshotFixture({
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            groupId: 'group-1',
            sessionIds: []
        });

        expect(() => validateAuthoritativeGroupSnapshot(snapshot)).not.toThrow();
        expect(() =>
            validateAuthoritativeGroupSnapshot({
                ...snapshot,
                group: { ...snapshot.group, [field]: snapshot.group[field] + 1 }
            })
        ).toThrow(diagnostic);
    });
});
