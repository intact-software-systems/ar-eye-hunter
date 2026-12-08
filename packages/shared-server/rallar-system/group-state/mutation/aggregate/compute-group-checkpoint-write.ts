import type { Group, GroupRef } from '@shared/api/group-types.ts';
import type { RoomCheckpoint } from '@shared/api/room-directors/room-checkpoint.ts';

import type { GroupCheckpointWrite, GroupMutationRead } from '../group-mutation-contracts.ts';

interface ComputeGroupCheckpointWriteInput {
    readonly ref: GroupRef;
    readonly group: Group;
    readonly stored: GroupMutationRead['checkpoint'];
    readonly save: RoomCheckpoint.Save;
}

interface GroupCheckpointRefusal {
    readonly rejectionCode: 'group-mutation-rejected' | 'room-checkpoint-revision-conflict';
    readonly message: string;
}

/** The enclosing group CAS fences the director epoch; the row's own revision fences the save it replaces. */
export function computeGroupCheckpointWrite(
    { ref, group, stored, save }: ComputeGroupCheckpointWriteInput
): GroupCheckpointRefusal | GroupCheckpointWrite {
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
