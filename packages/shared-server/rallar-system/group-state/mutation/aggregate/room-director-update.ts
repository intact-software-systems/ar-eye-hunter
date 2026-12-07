import { isRallarGroupDirectorSessionActive, readRallarGroupDirectorFromSnapshot } from '@shared/api/group-director.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { UpdateGroupRequest } from '@shared/api/state-types.ts';
import type { GroupUpdateCommand } from '../group-mutation-contracts.ts';

/** The room mutation that borrows authority from a director appointment. */
export function directorUpdateIntent(input: Pick<UpdateGroupRequest, 'roomClock' | 'roomDeadline' | 'roomCheckpoint'>) {
    if (input.roomCheckpoint) return { field: 'roomCheckpoint', epoch: input.roomCheckpoint.expectedDirectorEpoch };
    if (input.roomClock) return { field: 'roomClock', epoch: input.roomClock.expectedDirectorEpoch };
    if (input.roomDeadline?.expectedDirectorEpoch !== undefined) {
        return { field: 'roomDeadline', epoch: input.roomDeadline.expectedDirectorEpoch };
    }
}

interface DirectorChangeInput {
    readonly update: GroupUpdateCommand['input'];
    readonly snapshot: GroupSnapshot;
    readonly intent: NonNullable<ReturnType<typeof directorUpdateIntent>>;
    readonly nowEpochMs: number;
}

/** A director intent never inherits the session's other room privileges. */
export function refuseDirectorChange({
    update,
    snapshot,
    intent,
    nowEpochMs
}: DirectorChangeInput) {
    const appointment = readRallarGroupDirectorFromSnapshot(snapshot);
    if (
        appointment?.epoch !== intent.epoch || appointment.sessionId !== update.actorSessionId ||
        appointment.principalId !== update.actorPrincipalId ||
        !isRallarGroupDirectorSessionActive(snapshot, appointment, nowEpochMs)
    ) {
        return {
            rejectionCode: 'room-director-changed' as const,
            message: 'The requesting session no longer holds this room director appointment.'
        };
    }
    const allowed = ['actorPrincipalId', 'actorSessionId', 'reason', intent.field];
    if (Object.entries(update).some(([key, value]) => value != null && !allowed.includes(key))) {
        return {
            rejectionCode: 'group-mutation-rejected' as const,
            message: 'Director commands cannot change other room settings.'
        };
    }
    return null;
}
