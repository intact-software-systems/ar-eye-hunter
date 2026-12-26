import { describe, expect, it } from 'vitest';

import { toMembershipScopedGroupSnapshot } from '@shared-server/rallar-system/group-state/policy/group-snapshot-visibility-policy.ts';
import type { AuditStamp, Group, GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';

import { createGroupSnapshotFixture } from '../../../../shared-web/authoritative-group-fixtures.ts';

const OWNER_STAMP: AuditStamp = {
    atEpochMs: 2_000,
    actor: { kind: 'session', sessionId: 'owner-session', principalId: 'owner' },
    reason: 'owner-reason',
    traceId: 'owner-trace',
    requestId: 'owner-request'
};
const VISITOR_STAMP: AuditStamp = {
    atEpochMs: 3_000,
    actor: { kind: 'session', sessionId: 'visitor-session', principalId: 'visitor' },
    reason: 'visitor-reason',
    traceId: 'visitor-trace',
    requestId: 'visitor-request'
};
const UNATTRIBUTED_STAMP: AuditStamp = {
    atEpochMs: 2_000,
    actor: { kind: 'service', serviceId: 'rallar-server' },
    reason: null,
    traceId: null,
    requestId: null
};

describe('toMembershipScopedGroupSnapshot', () => {
    it.each(['pending', 'invited', 'left', 'removed', 'banned'] as const)(
        'shows a %s principal its own row and the aggregate facts only',
        (status) => {
            const snapshot = createSnapshotWithVisitor(status);
            const { guestInvitation: _invitation, ...group } = snapshot.group;

            const scoped = toMembershipScopedGroupSnapshot(snapshot, 'visitor');

            expect(scoped).toEqual({
                ...snapshot,
                group: {
                    ...group,
                    metadata: { rallarDirectoryListing: 'unlisted' },
                    formationElectorate: [],
                    created: UNATTRIBUTED_STAMP,
                    updated: VISITOR_STAMP
                },
                members: [expect.objectContaining({ principalId: 'visitor', status, invitedByPrincipalId: null })],
                activeSessions: [],
                publicationGrants: []
            });
            expect(scoped.group).not.toHaveProperty('guestInvitation');
        }
    );

    it.each(
        [
            ['pending', 'visitor'],
            ['invited', 'visitor'],
            ['left', 'visitor'],
            ['removed', 'visitor'],
            ['banned', 'visitor'],
            ['banned', 'stranger']
        ] as const
    )(
        'names no other principal than the owner of a room with a %s member to the %s',
        (status, principalId) => {
            const scoped = toMembershipScopedGroupSnapshot(createSnapshotWithVisitor(status), principalId);
            const { ownerPrincipalId, ...group } = scoped.group;

            expect(ownerPrincipalId).toBe('owner');
            expect(JSON.stringify({ ...scoped, group })).not.toContain('owner-');
            expect(JSON.stringify({ ...scoped, group })).not.toContain('"owner"');
        }
    );

    it.each(['removed', 'banned'] as const)('keeps when, and not by whom, a principal was %s', (status) => {
        const [member] = toMembershipScopedGroupSnapshot(createSnapshotWithVisitor(status), 'visitor').members;

        expect(member).toMatchObject({ joined: VISITOR_STAMP, updated: UNATTRIBUTED_STAMP, [status]: UNATTRIBUTED_STAMP });
    });

    it('keeps the stamps the principal wrote itself', () => {
        const [member] = toMembershipScopedGroupSnapshot(createSnapshotWithVisitor('left'), 'visitor').members;

        expect(member).toMatchObject({ joined: VISITOR_STAMP, updated: VISITOR_STAMP, left: VISITOR_STAMP });
    });

    it.each(
        [
            { status: 'archived', archived: OWNER_STAMP, deleted: null },
            { status: 'deleted', archived: OWNER_STAMP, deleted: OWNER_STAMP }
        ] as const
    )('keeps when, and not by whom, a room was $status', (ended) => {
        const snapshot = createSnapshotWithVisitor('left');

        const scoped = toMembershipScopedGroupSnapshot({ ...snapshot, group: toEndedGroup(snapshot.group, ended) }, 'visitor');

        expect(scoped.group).toMatchObject({
            status: ended.status,
            archived: UNATTRIBUTED_STAMP,
            deleted: ended.deleted && UNATTRIBUTED_STAMP
        });
    });

    it('shows a room without a listing setting no metadata at all', () => {
        const snapshot = createSnapshotWithVisitor('left');

        const scoped = toMembershipScopedGroupSnapshot(
            { ...snapshot, group: { ...snapshot.group, metadata: { theme: 'harbour' } } },
            'visitor'
        );

        expect(scoped.group.metadata).toEqual({});
    });

    it('shows a principal without a membership no row at all', () => {
        const scoped = toMembershipScopedGroupSnapshot(createSnapshotWithVisitor('left'), 'stranger');

        expect(scoped).toMatchObject({ members: [], activeSessions: [], publicationGrants: [] });
    });

    it('leaves the snapshot of an active member unchanged', () => {
        const snapshot = createSnapshotWithVisitor('active');

        expect(toMembershipScopedGroupSnapshot(snapshot, 'visitor')).toBe(snapshot);
    });
});

function toEndedGroup(
    group: Group,
    ended:
        | Readonly<{ status: 'archived'; archived: AuditStamp; deleted: null; }>
        | Readonly<{ status: 'deleted'; archived: AuditStamp; deleted: AuditStamp; }>
): Group {
    const { status: _status, archived: _archived, deleted: _deleted, ...rest } = group;
    return { ...rest, ...ended };
}

function createVisitor(owner: GroupMember, status: GroupMember['status']): GroupMember {
    const base = {
        ...owner,
        principalId: 'visitor',
        role: 'member',
        updated: OWNER_STAMP,
        invitedByPrincipalId: 'owner',
        left: null,
        removed: null,
        banned: null
    } as const;
    switch (status) {
        case 'active':
            return { ...base, status, joined: VISITOR_STAMP };
        case 'invited':
        case 'pending':
            return { ...base, status, joined: null };
        case 'left':
            return { ...base, status, joined: VISITOR_STAMP, updated: VISITOR_STAMP, left: VISITOR_STAMP };
        case 'removed':
            return { ...base, status, joined: VISITOR_STAMP, removed: OWNER_STAMP };
        case 'banned':
            return { ...base, status, joined: VISITOR_STAMP, banned: OWNER_STAMP };
    }
}

function createSnapshotWithVisitor(status: GroupMember['status']): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId: 'room-1',
        sessionIds: ['owner']
    });
    const owner = snapshot.members[0]!;
    return {
        ...snapshot,
        group: {
            ...snapshot.group,
            metadata: {
                rallarDirectoryListing: 'unlisted',
                rallarDirector: { principalId: 'owner', sessionId: 'owner-session' },
                rallarJoinCode: { version: 1, verifier: 'owner-verifier', expiresAtEpochMs: 9_000, rotatedAtEpochMs: 1_000 },
                theme: 'owner-harbour'
            },
            formationElectorate: [owner.principalId],
            guestInvitation: { verifier: 'a'.repeat(64), expiresAtEpochMs: 9_000 },
            created: OWNER_STAMP,
            updated: VISITOR_STAMP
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
