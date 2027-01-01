import type { GroupMember } from '@shared/api/group-types.ts';

export function createTestRoomMember(
    principalId: string,
    { role, joinedAtEpochMs }: { readonly role: GroupMember['role']; readonly joinedAtEpochMs: number; }
): GroupMember {
    const stamp = {
        atEpochMs: joinedAtEpochMs,
        actor: { kind: 'session', sessionId: `${principalId}-session`, principalId },
        reason: null,
        traceId: null,
        requestId: null
    } as const;
    return {
        applicationId: 'app',
        workspaceId: 'main',
        groupId: 'room',
        principalId,
        role,
        status: 'active',
        joined: stamp,
        updated: stamp,
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null,
        left: null,
        removed: null,
        banned: null
    };
}
