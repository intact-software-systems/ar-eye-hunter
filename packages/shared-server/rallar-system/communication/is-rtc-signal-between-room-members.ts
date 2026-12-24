import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import { requireActiveGroup } from '../group-state/policy/group-policy-primitives.ts';
import { toAuthorizedRoomAudience } from '../websocket/room-publication/to-authorized-room-audience.ts';

export interface RtcSignalRoomMembership {
    /** The room the signal names. */
    readonly room: GroupRef;
    /** What the room read answered for it; undefined when the store holds no such room. */
    readonly snapshot: GroupSnapshot | undefined;
    readonly senderSessionId: string;
    readonly recipientSessionId: string;
    readonly nowEpochMs: number;
}

/**
 * Whether a signal travels between two current members of the room it names (D1256). A current member is a session of
 * the audience a room message reaches: live in the room's presence, for a member whose status is active and whose
 * guest access has not ended, in a room that is neither archived, deleted nor expired. A member that left, was removed
 * or was banned is none, and neither is a member's session outside the room's presence. A signal sets a connection up
 * and is no application data: a spectator's signal passes, and so does one in a room that is not active yet.
 */
export function isRtcSignalBetweenRoomMembers(input: RtcSignalRoomMembership): boolean {
    const { snapshot, nowEpochMs } = input;
    if (
        snapshot === undefined || !isSameGroupRef(snapshot.group, input.room) ||
        requireActiveGroup(snapshot.group, nowEpochMs) !== undefined
    ) {
        return false;
    }
    const members = toAuthorizedRoomAudience(
        snapshot,
        { targets: { mode: 'unicast', toPeerId: input.recipientSessionId, groupRef: input.room } },
        nowEpochMs
    ).sessions.map((session) => session.sessionId);
    return members.includes(input.senderSessionId) && members.includes(input.recipientSessionId);
}
