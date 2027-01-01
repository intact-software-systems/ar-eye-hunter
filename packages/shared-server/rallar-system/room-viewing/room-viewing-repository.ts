import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomViewingRecord } from '@shared/api/room-viewing/room-viewing.ts';

import type { RuntimeStateReadBatchSelector } from '../../runtime-state/read-batch/runtime-state-read-batch.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateRepositoryLike } from '../../runtime-state/runtime-state-repository.ts';
import { groupStateGroupStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { toGroupStateReadBatchLiveSelections } from '../group-state/persistence/group-state-persistence-contracts.ts';
import { canonicalStoredRoomViewing, ROOM_VIEWINGS_NAMESPACE } from './room-viewing-storage.ts';

export class RoomViewingRepository {
    private readonly runtime: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch'>;

    constructor(runtime: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch'>) {
        this.runtime = runtime;
    }

    async find(roomRef: GroupRef): Promise<RuntimeStateEntryValue<RoomViewingRecord> | null> {
        const selectors: readonly RuntimeStateReadBatchSelector[] = [{
            selectorId: 'viewing',
            kind: 'key',
            namespace: ROOM_VIEWINGS_NAMESPACE,
            key: groupStateGroupStorageKey(roomRef)
        }];
        const selections = await this.runtime.readRuntimeStateBatch(selectors);
        const [stored] = toGroupStateReadBatchLiveSelections(selectors, selections, Date.now())
            .flatMap(({ entries }) => entries);
        return stored ? canonicalStoredRoomViewing(stored, roomRef) : null;
    }
}
