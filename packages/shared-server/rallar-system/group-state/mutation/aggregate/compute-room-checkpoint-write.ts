import type { Group, GroupRef } from '@shared/api/group-types.ts';
import type { RoomCheckpoint } from '@shared/api/room-directors/room-checkpoint.ts';

import type { GroupMutationRead, RoomCheckpointWrite } from '../group-mutation-contracts.ts';

interface ComputeRoomCheckpointWriteInput {
    readonly ref: GroupRef;
    readonly group: Group;
    readonly stored: GroupMutationRead['roomCheckpoint'];
    readonly save: RoomCheckpoint.Save;
}

interface RoomCheckpointRefusal {
    readonly rejectionCode: 'group-mutation-rejected' | 'room-checkpoint-revision-conflict';
    readonly message: string;
}

/** The enclosing group CAS fences the director epoch; the row's own revision fences the save it replaces. */
export function computeRoomCheckpointWrite(
    { ref, group, stored, save }: ComputeRoomCheckpointWriteInput
): RoomCheckpointRefusal | RoomCheckpointWrite {
    if (group.kind !== 'room') {
        return { rejectionCode: 'group-mutation-rejected', message: 'Checkpoints require a room.' };
    }
    if ((stored?.value.checkpoint.revision ?? 0) !== save.expectedRevision) {
        return { rejectionCode: 'room-checkpoint-revision-conflict', message: 'Room checkpoint revision has changed.' };
    }
    const value = { ...ref, checkpoint: { revision: save.expectedRevision + 1, value: save.value } };
    return stored === null
        ? { operation: 'insert', value }
        : { operation: 'update', value, expectedRevision: stored.entry.revision };
}
