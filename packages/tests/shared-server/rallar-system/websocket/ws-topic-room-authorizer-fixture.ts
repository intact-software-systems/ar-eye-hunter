import type {
    RallarServerWsRoomAuthorizer
} from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import { createGroupRoomWsAuthorizer, type GroupRoomWsAuthorizerDependencies } from '@shared-server/rallar-system/websocket/ws-topic-room-authorizer.ts';
import type {
    AuditStamp,
    Group,
    GroupMember,
    GroupSnapshot
} from '@shared/api/group-types.ts';

import { createTestGroup } from '../../../create-test-group.ts';

export interface TestGroupRoomWsAuthorizerDependencies {
    readonly readGroupSnapshot: GroupRoomWsAuthorizerDependencies['readGroupSnapshot'];
    /** Absent for a test that authorizes members topics only, which never read a publication authority. */
    readonly readPublicationAuthority?: GroupRoomWsAuthorizerDependencies['readPublicationAuthority'];
    readonly readPreActivationAppData?: GroupRoomWsAuthorizerDependencies['readPreActivationAppData'];
    readonly nowEpochMs?: GroupRoomWsAuthorizerDependencies['nowEpochMs'];
}

export function createTestGroupRoomWsAuthorizer(
    dependencies: TestGroupRoomWsAuthorizerDependencies
): RallarServerWsRoomAuthorizer {
    return createGroupRoomWsAuthorizer({
        readGroupSnapshot: dependencies.readGroupSnapshot,
        readPublicationAuthority: dependencies.readPublicationAuthority ??
            (() => Promise.reject(new Error('A members topic reads no publication authority.'))),
        readPreActivationAppData: dependencies.readPreActivationAppData ?? (() => 'allowed'),
        nowEpochMs: dependencies.nowEpochMs ?? Date.now
    });
}

export function withoutActiveSessions(snapshot: GroupSnapshot): GroupSnapshot {
    return {
        ...snapshot,
        activeSessions: [],
        onlineMemberCount: 0
    };
}

export function withMemberStatus(
    snapshot: GroupSnapshot,
    status: 'removed' | 'banned'
): GroupSnapshot {
    const target = snapshot.members[0];
    if (!target) {
        throw new Error('Expected member fixture');
    }
    const fixtureOwner: GroupMember = {
        ...target,
        principalId: 'fixture-owner',
        role: 'owner',
        status: 'active',
        joined: target.updated,
        left: null,
        removed: null,
        banned: null
    };
    return {
        ...snapshot,
        group: {
            ...snapshot.group,
            ownerPrincipalId: fixtureOwner.principalId,
            activeMemberCount: 1
        },
        members: [
            ...snapshot.members.map((member): GroupMember =>
                status === 'removed'
                    ? {
                        ...member,
                        role: 'member',
                        status: 'removed',
                        left: null,
                        removed: member.updated,
                        banned: null
                    }
                    : {
                        ...member,
                        role: 'member',
                        status: 'banned',
                        left: null,
                        removed: null,
                        banned: member.updated
                    }
            ),
            fixtureOwner
        ],
        memberCount: 1
    };
}

export interface CreateGroupSnapshotInput {
    readonly groupId: string;
    readonly applicationId: string;
    readonly workspaceId: string;
    readonly sessionIds: readonly [string, ...string[]];
    readonly snapshotVersion: number;
    readonly expiresAtEpochMs?: number;
}

export function createGroupSnapshot(input: CreateGroupSnapshotInput): GroupSnapshot {
    const {
        groupId,
        applicationId,
        workspaceId,
        sessionIds,
        snapshotVersion
    } = input;
    const created = createAuditStamp(1);
    const updated = createAuditStamp(snapshotVersion);
    return {
        causalRevision: {
            groupRevision: snapshotVersion,
            presenceRevision: snapshotVersion
        },
        group: createTestGroup({
            applicationId,
            workspaceId,
            groupId,
            displayName: groupId,
            snapshotVersion,
            metadataVersion: 1,
            rosterVersion: 1,
            presenceVersion: snapshotVersion,
            ownerPrincipalId: sessionIds[0],
            activeMemberCount: sessionIds.length,
            created,
            updated
        }),
        members: sessionIds.map((sessionId, index) => ({
            applicationId,
            workspaceId,
            groupId,
            principalId: sessionId,
            role: index === 0 ? 'owner' : 'member',
            status: 'active',
            joined: created,
            updated,
            invitedByPrincipalId: null,
            invitationExpiresAtEpochMs: null,
            left: null,
            removed: null,
            banned: null
        })),
        activeSessions: createGroupSessions(input),
        memberCount: sessionIds.length,
        onlineMemberCount: sessionIds.length,
        publicationGrants: []
    };
}

export function withGroupStatus(group: Group, status: 'archived' | 'deleted'): Group {
    if (status === 'archived') {
        return {
            ...group,
            status: 'archived',
            archived: group.updated,
            deleted: null
        };
    }
    return {
        ...group,
        status: 'deleted',
        archived: null,
        deleted: group.updated
    };
}

function createAuditStamp(atEpochMs: number): AuditStamp {
    return {
        atEpochMs,
        actor: { kind: 'service', serviceId: 'test' },
        reason: null,
        traceId: null,
        requestId: null
    };
}
function createGroupSessions(input: CreateGroupSnapshotInput): GroupSnapshot['activeSessions'] {
    const { groupId, applicationId, workspaceId, sessionIds, snapshotVersion, expiresAtEpochMs = 4_000_000_000_000 } = input;
    return sessionIds.map((sessionId) => ({
        applicationId,
        workspaceId,
        groupId,
        sessionId,
        principalId: sessionId,
        generationId: `generation-${sessionId}`,
        connectionGenerationId: `ws-generation-${sessionId}`,
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: 1,
        status: 'active',
        disconnectedAtEpochMs: null,
        disconnectReason: null,
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: snapshotVersion,
        expiresAtEpochMs
    }));
}
