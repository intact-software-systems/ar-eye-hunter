import { describe, expect, it } from 'vitest';

import { mergeJoinCode, readJoinCode } from '@shared-server/rallar-system/group-state/policy/group-join-code.ts';
import { toMembershipScopedGroupSnapshot } from '@shared-server/rallar-system/group-state/policy/group-snapshot-visibility-policy.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';

import { createGroupSnapshotFixture } from '../../../../shared-web/authoritative-group-fixtures.ts';

const JOIN_CODE = { version: 1, verifier: 'join-code-verifier', expiresAtEpochMs: 9_000, rotatedAtEpochMs: 1_000 };

describe('toMembershipScopedGroupSnapshot', () => {
    it.each(['pending', 'invited', 'left', 'removed', 'banned'] as const)(
        'shows a %s principal its own row and the aggregate facts only',
        (status) => {
            const snapshot = createSnapshotWithVisitor(status);
            const { guestInvitation: _invitation, ...group } = snapshot.group;

            const scoped = toMembershipScopedGroupSnapshot(snapshot, 'visitor');

            expect(scoped).toEqual({
                ...snapshot,
                group: { ...group, metadata: { theme: 'harbour' }, formationElectorate: [] },
                members: [expect.objectContaining({ principalId: 'visitor', status })],
                activeSessions: [],
                publicationGrants: []
            });
            expect(scoped.group).not.toHaveProperty('guestInvitation');
        }
    );

    it('shows a principal without a membership no row at all', () => {
        const scoped = toMembershipScopedGroupSnapshot(createSnapshotWithVisitor('left'), 'stranger');

        expect(scoped).toMatchObject({ members: [], activeSessions: [], publicationGrants: [] });
        expect(readJoinCode(scoped.group.metadata)).toBeUndefined();
    });

    it('leaves the snapshot of an active member unchanged', () => {
        const snapshot = createSnapshotWithVisitor('active');

        expect(toMembershipScopedGroupSnapshot(snapshot, 'visitor')).toBe(snapshot);
    });
});

function createVisitor(owner: GroupMember, status: GroupMember['status']): GroupMember {
    const base = { ...owner, principalId: 'visitor', role: 'member', left: null, removed: null, banned: null } as const;
    const stamp = owner.updated;
    switch (status) {
        case 'active':
            return { ...base, status, joined: stamp };
        case 'invited':
        case 'pending':
            return { ...base, status, joined: null };
        case 'left':
            return { ...base, status, joined: stamp, left: stamp };
        case 'removed':
            return { ...base, status, joined: stamp, removed: stamp };
        case 'banned':
            return { ...base, status, joined: stamp, banned: stamp };
    }
}

function createSnapshotWithVisitor(status: GroupMember['status']): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId: 'room-1',
        sessionIds: ['alice-session']
    });
    const owner = snapshot.members[0]!;
    return {
        ...snapshot,
        group: {
            ...snapshot.group,
            metadata: mergeJoinCode({ theme: 'harbour' }, JOIN_CODE),
            formationElectorate: [owner.principalId],
            guestInvitation: { verifier: 'a'.repeat(64), expiresAtEpochMs: 9_000 }
        },
        members: [...snapshot.members, createVisitor(owner, status)],
        publicationGrants: [{
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            groupId: 'room-1',
            principalId: owner.principalId,
            topics: {},
            updated: owner.updated
        }]
    };
}
