import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { GroupMutationAuthorizationError } from '../../group-state/group-mutation-authority.ts';
import { readPresentGroupParticipant } from '../../group-state/presence/read-present-group-participant.ts';
import { playerOffer } from '@shared/api/room-events/room-event-courts.ts';
import type { RoomEventAuthority } from '../room-event-authority.ts';

interface HandoverPresenceInput extends RoomEventAuthority.Dependencies {
    readonly event: RoomEvent;
    readonly recipientId: string;
    readonly now: number;
    readonly acceptingSession?: string;
}

export async function readHandoverPresence(input: HandoverPresenceInput): Promise<RuntimeStateGuardedBatchEffect[]> {
    const { event, recipientId, now, acceptingSession } = input;
    const seat = playerOffer(event, recipientId);
    const rooms = [event.lobby];
    if (seat?.deadline === null) rooms.push({ ...event.lobby, groupId: seat.groupId });
    for (const room of rooms) {
        const present = await readPresentGroupParticipant({ ...input, scope: room, player: recipientId, now, sessionId: acceptingSession, allowSpectator: true });
        if (present) return [...present.fences];
    }
    throw new GroupMutationAuthorizationError('The handover recipient must be present in the event.');
}
