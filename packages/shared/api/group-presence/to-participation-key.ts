import type { GroupMember } from '../group-types.ts';

/**
 * Names one stay of a member in one role. A lost connection keeps it; leaving and returning, or another role, gives
 * another key, so what a player consented to earlier no longer holds.
 */
export function toParticipationKey(member: GroupMember): string {
    return JSON.stringify([
        member.applicationId,
        member.workspaceId,
        member.groupId,
        member.principalId,
        member.role,
        member.updated.atEpochMs,
        member.updated.requestId,
        member.updated.traceId
    ]);
}
