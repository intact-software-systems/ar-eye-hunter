import type { ApiJsonValue } from '../api/api-json-value.ts';
import { readActiveGroupSessionRole } from '../api/group-spectating.ts';
import type { GroupRef, GroupSnapshot } from '../api/group-types.ts';
import type { RallarGameParticipant } from './rematch.ts';

/** Transport reconnects preserve consent; a changed membership requires fresh consent. */
export function readRallarGameParticipants(
    snapshot: GroupSnapshot | undefined,
    nowEpochMs: number
): readonly RallarGameParticipant[] {
    if (!snapshot) {
        return [];
    }
    return snapshot.activeSessions.flatMap((session) => {
        const role = readActiveGroupSessionRole(snapshot, session.sessionId, nowEpochMs);
        const member = snapshot.members.find((candidate) => candidate.principalId === session.principalId);
        if (!member || role === undefined || role === 'spectator') {
            return [];
        }
        return [{
            sessionId: session.sessionId,
            participationKey: JSON.stringify([
                member.applicationId,
                member.workspaceId,
                member.groupId,
                member.principalId,
                member.role,
                member.updated.atEpochMs,
                member.updated.requestId,
                member.updated.traceId
            ])
        }];
    });
}

/** Recover historical identity for results after a player has disconnected. Never grants live access. */
export function decodeRallarParticipantPrincipalId(participant: RallarGameParticipant, room: GroupRef): string {
    let key: ApiJsonValue;
    try {
        key = JSON.parse(participant.participationKey);
    }
    catch {
        throw new TypeError('Invalid game participation key');
    }
    if (!Array.isArray(key) || key.length !== 8) {
        throw new TypeError('Invalid game participation key');
    }
    const [applicationId, workspaceId, groupId, principalId, role, atEpochMs, requestId, traceId] = key;
    if (
        applicationId !== room.applicationId || workspaceId !== room.workspaceId || groupId !== room.groupId ||
        typeof principalId !== 'string' || !principalId ||
        (role !== 'owner' && role !== 'admin' && role !== 'member') ||
        !Number.isSafeInteger(atEpochMs) || atEpochMs < 0 ||
        (requestId !== null && typeof requestId !== 'string') ||
        (traceId !== null && typeof traceId !== 'string') ||
        JSON.stringify(key) !== participant.participationKey
    ) {
        throw new TypeError('Invalid game membership for this room');
    }
    return principalId;
}
