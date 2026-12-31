import { requireActiveGroup } from '@shared-server/rallar-system/group-state/policy/group-policy-primitives.ts';
import { resolveActiveRoomPrincipalIds } from '@shared-server/rallar-system/websocket/room-publication/to-authorized-room-audience.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

import {
    filterGrantedWsRecipientSessionIds,
    type FilterGrantedWsRecipientSessionIdsInput
} from './filter-granted-ws-recipient-session-ids.ts';

export interface FilterKeptCopyWsSessionIdsInput
    extends Omit<FilterGrantedWsRecipientSessionIdsInput, 'durableEligibleSessionIds' | 'departedPublisher'> {
    /** The candidates whose socket here is open and in the row's scope, with the principal each is signed in as. */
    readonly principalIdBySessionId: ReadonlyMap<string, string>;
}

/**
 * Who may still read a room copy kept for them (D1491), as of one fresh read. A granted row is judged as every step
 * judges it, but a publisher that has no session in the room takes nothing from its recipients. Any other asks for
 * membership and not presence: a page that reconnects opens its socket before it is present in the room again. Nobody
 * for a room with no current snapshot, one that is not active, or a read that answers for another room; a failed read
 * rejects, so the copy waits for its retry.
 */
export async function filterKeptCopyWsSessionIds(
    input: FilterKeptCopyWsSessionIdsInput
): Promise<readonly string[]> {
    const { message, principalIdBySessionId, nowEpochMs } = input;
    const openSessionIds = input.candidateSessionIds.filter((sessionId) => principalIdBySessionId.has(sessionId));
    if (input.grantedTopics.has(message.route.topicId)) {
        return await filterGrantedWsRecipientSessionIds({
            ...input,
            durableEligibleSessionIds: openSessionIds,
            departedPublisher: 'allowed'
        });
    }
    const groupRef = readALTargetGroupRef(message);
    if (groupRef === undefined || openSessionIds.length === 0) {
        return [];
    }
    const snapshot = (await input.readPublicationAuthority(groupRef, message.route.topicId))?.snapshot;
    if (
        snapshot === undefined || !isSameGroupRef(snapshot.group, groupRef) ||
        requireActiveGroup(snapshot.group, nowEpochMs) !== undefined
    ) {
        return [];
    }
    const members = resolveActiveRoomPrincipalIds(snapshot, nowEpochMs);
    return openSessionIds.filter((sessionId) => members.has(principalIdBySessionId.get(sessionId)!));
}
