import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

import { requireActiveGroup } from '../group-state/policy/group-policy-primitives.ts';
import { toAuthorizedRoomAudience } from '../websocket/room-publication/to-authorized-room-audience.ts';
import type { DirectMessageRoomCheck } from './direct-message-room-check.ts';

/**
 * The recipient of a signal that travels between two current members of the room it names (D1256), else `undefined`. A
 * current member is a session of the audience a room message reaches: live in the room's presence, for a member whose
 * status is active and whose guest access has not ended, in a room that is neither archived, deleted nor expired. A
 * member that left, was removed or was banned is none, and neither is a member's session outside the room's presence. A
 * signal sets a connection up and is no application data: a spectator's signal passes, and so does one in a room that is
 * not active yet.
 */
export function resolveRtcSignalRecipients(
    message: ALMessage,
    { snapshot }: Pick<DirectMessageRoomCheck.Room, 'snapshot'>,
    nowEpochMs: number
): readonly string[] | undefined {
    const { targets } = message;
    const room = readALTargetGroupRef(message);
    if (
        targets?.mode !== 'unicast' || room === undefined || snapshot === undefined ||
        !isSameGroupRef(snapshot.group, room) || requireActiveGroup(snapshot.group, nowEpochMs) !== undefined
    ) {
        return undefined;
    }
    const members = toAuthorizedRoomAudience(snapshot, { targets: { mode: 'multicast', groupRef: room } }, nowEpochMs)
        .sessions.map((session) => session.sessionId);
    return members.includes(message.id.senderId) && members.includes(targets.toPeerId) ? [targets.toPeerId] : undefined;
}
