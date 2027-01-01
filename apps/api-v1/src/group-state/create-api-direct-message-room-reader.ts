import type { DirectMessageRoomCheck } from '@shared-server/rallar-system/communication/direct-message-room-check.ts';
import type { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { blocksGroupPreActivationData } from '@shared-server/rallar-system/group-state/policy/group-message-policy.ts';
import { createRuntimeStateVersionReader } from '@shared-server/runtime-state/postgres/create-runtime-state-version-reader.ts';

import type { ApiV1MutationRuntime } from '../composition/create-api-v1-mutation-runtime.ts';
import type { ReadDated } from '../db/dated-database-read.ts';
import { toPreActivationAppData } from '../services/ws-topic-room-authorizer.ts';

export interface ApiDirectMessageRoomReaderDependencies {
    readonly readDated: ReadDated;
    readonly snapshots: Pick<ApiV1MutationRuntime['groupCurrentSnapshotCache'], 'readSnapshot'>;
    readonly policies: Pick<GroupStateRepository, 'readLifecyclePolicy'>;
}

/**
 * Reads a room as its direct messages are judged by. Only a room that is not active yet costs a second read, of its
 * policy, which is made after that of the room and so is at least as new.
 */
export function createApiDirectMessageRoomReader(
    { readDated, snapshots, policies }: ApiDirectMessageRoomReaderDependencies
): DirectMessageRoomCheck.Dependencies['readRoom'] {
    return async (room) => {
        const { value: snapshot, sentAtMs } = await readDated((query) =>
            snapshots.readSnapshot(room, createRuntimeStateVersionReader(query))
        );
        const isBeforeActive = snapshot !== undefined && blocksGroupPreActivationData(snapshot.group.lifecycleState);
        return {
            snapshot,
            currentAtMs: sentAtMs,
            preActivationAppData: isBeforeActive
                ? toPreActivationAppData(await policies.readLifecyclePolicy(room))
                : undefined
        };
    };
}
