import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { readActiveGroupSessionRole } from '../../../packages/shared/api/group-spectating.ts';

export const scope = { applicationId: 'rallar-table', workspaceId: 'default' };

export interface TableParticipant {
    readonly principalId: string;
    readonly sessionId: string;
    readonly generationId: string;
}

export function readTableParticipants(snapshot: GroupSnapshot | undefined, now: number): TableParticipant[] {
    if (!snapshot) {
        return [];
    }
    return snapshot.activeSessions.flatMap(({ principalId, sessionId, generationId }) => {
        const role = readActiveGroupSessionRole(snapshot, sessionId, now);
        return role && role !== 'spectator' ? [{ principalId, sessionId, generationId }] : [];
    });
}
