import { requireActiveGroup } from '@shared-server/rallar-system/group-state/policy/group-policy-primitives.ts';
import { toAuthorizedRoomAudience } from '@shared-server/rallar-system/websocket/room-publication/to-authorized-room-audience.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { CapturedWsRecipientEligibilityInputDto } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';

import type { FilterGrantedWsRecipientSessionIdsInput } from './filter-granted-ws-recipient-session-ids.ts';

export interface FilterRoomAudienceWsSessionIdsInput extends CapturedWsRecipientEligibilityInputDto {
    readonly readPublicationAuthority: FilterGrantedWsRecipientSessionIdsInput['readPublicationAuthority'];
    readonly nowEpochMs: number;
}

/**
 * The candidates the room's audience holds before a topic's subscriptions narrow it (B6), in candidate order: live
 * sessions of active members as the row's narrowing admits them, each with a live connection generation anywhere.
 * Nobody for a row that names no room, a room with no current snapshot or that is not active, or a read that answers
 * for another room; a failed read rejects, so the row retries.
 */
export async function filterRoomAudienceWsSessionIds(
    input: FilterRoomAudienceWsSessionIdsInput
): Promise<readonly string[]> {
    const { message, candidateSessionIds } = input;
    const groupRef = readALTargetGroupRef(message);
    if (groupRef === undefined || message.targets === undefined) {
        return [];
    }
    const authority = await input.readPublicationAuthority(groupRef, message.route.topicId);
    if (
        authority === undefined || !isSameGroupRef(authority.snapshot.group, groupRef) ||
        requireActiveGroup(authority.snapshot.group, input.nowEpochMs) !== undefined
    ) {
        return [];
    }
    const room = toAuthorizedRoomAudience(
        authority.snapshot,
        { ...message, targets: message.targets },
        input.nowEpochMs
    );
    const roomSessionIds = new Set(room.sessions.map((session) => session.sessionId));
    return candidateSessionIds.filter((sessionId) =>
        roomSessionIds.has(sessionId) && Object.hasOwn(authority.liveSessionGenerations, sessionId)
    );
}
