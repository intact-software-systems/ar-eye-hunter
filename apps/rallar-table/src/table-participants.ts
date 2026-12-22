import type { GroupSnapshot } from '@shared/api/group-types.ts';

export const scope = { applicationId: 'rallar-table', workspaceId: 'default' };

export interface TableParticipant {
    readonly principalId: string;
    readonly sessionId: string;
    readonly generationId: string;
}

export function readTableParticipants(snapshot: GroupSnapshot | undefined, now: number): TableParticipant[] {
    if (!snapshot || snapshot.group.status !== 'active') {
        return [];
    }
    return snapshot.activeSessions.filter((session) =>
        session.status === 'active' && session.expiresAtEpochMs > now &&
        snapshot.members.some((member) =>
            member.principalId === session.principalId && member.status === 'active' && member.role !== 'spectator'
        )
    )
        .map(({ principalId, sessionId, generationId }) => ({ principalId, sessionId, generationId }));
}
