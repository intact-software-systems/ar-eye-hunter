import { isRallarGroupDirectorSessionActive, readRallarGroupDirectorFromSnapshot } from '@shared/api/group-director.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { UpdateGroupRequest } from '@shared/api/state-types.ts';

import type { GroupUpdateCommand } from '../group-mutation-contracts.ts';

/** A room update that borrows its authority from a director appointment instead of the session's room role. */
export interface RoomDirectorUpdate {
    readonly field: 'roomCheckpoint' | 'roomClock' | 'roomDeadline';
    readonly expectedDirectorEpoch: number;
}

export interface RoomDirectorUpdateIssue {
    readonly rejectionCode: 'room-director-changed' | 'group-mutation-rejected';
    readonly message: string;
}

interface ValidateRoomDirectorUpdateInput {
    readonly update: GroupUpdateCommand['input'];
    readonly snapshot: GroupSnapshot;
    readonly directorUpdate: RoomDirectorUpdate;
    readonly nowEpochMs: number;
}

export function resolveRoomDirectorUpdate(
    input: Pick<UpdateGroupRequest, 'roomCheckpoint' | 'roomClock' | 'roomDeadline'>
): RoomDirectorUpdate | null {
    if (input.roomCheckpoint) {
        return { field: 'roomCheckpoint', expectedDirectorEpoch: input.roomCheckpoint.expectedDirectorEpoch };
    }
    if (input.roomClock) {
        return { field: 'roomClock', expectedDirectorEpoch: input.roomClock.expectedDirectorEpoch };
    }
    if (input.roomDeadline?.expectedDirectorEpoch !== undefined) {
        return { field: 'roomDeadline', expectedDirectorEpoch: input.roomDeadline.expectedDirectorEpoch };
    }
    return null;
}

/** A director update never inherits the session's other room privileges. */
export function validateRoomDirectorUpdate(
    { update, snapshot, directorUpdate, nowEpochMs }: ValidateRoomDirectorUpdateInput
): readonly RoomDirectorUpdateIssue[] {
    const issues: RoomDirectorUpdateIssue[] = [];
    const appointment = readRallarGroupDirectorFromSnapshot(snapshot);
    if (
        appointment?.epoch !== directorUpdate.expectedDirectorEpoch ||
        appointment.sessionId !== update.actorSessionId ||
        appointment.principalId !== update.actorPrincipalId ||
        !isRallarGroupDirectorSessionActive(snapshot, appointment, nowEpochMs)
    ) {
        issues.push({
            rejectionCode: 'room-director-changed',
            message: 'The requesting session no longer holds this room director appointment.'
        });
    }
    const allowed = ['actorPrincipalId', 'actorSessionId', 'reason', directorUpdate.field];
    if (Object.entries(update).some(([key, value]) => value != null && !allowed.includes(key))) {
        issues.push({
            rejectionCode: 'group-mutation-rejected',
            message: 'Director commands cannot change other room settings.'
        });
    }
    return issues;
}
