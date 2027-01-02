import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomViewingRecord } from '@shared/api/room-viewing/room-viewing.ts';

import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateRepositoryLike } from '../../runtime-state/runtime-state-repository.ts';
import { groupStateGroupStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { toGroupStateReadBatchLiveSelections } from '../group-state/persistence/group-state-persistence-contracts.ts';
import type { JsonWireValue } from '../protocol/json-wire-identity.ts';
import {
    canonicalStoredRoomViewing,
    canonicalStoredViewedRoom,
    ROOM_VIEWINGS_NAMESPACE,
    toViewedRoomStorageKey,
    VIEWED_ROOMS_NAMESPACE
} from './room-viewing-storage.ts';

export class RoomViewingRepository {
    private readonly runtime: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch'>;

    constructor(runtime: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch'>) {
        this.runtime = runtime;
    }

    async find(roomRef: GroupRef): Promise<RuntimeStateEntryValue<RoomViewingRecord> | null> {
        const stored = await this.findRow(ROOM_VIEWINGS_NAMESPACE, groupStateGroupStorageKey(roomRef));
        return stored && canonicalStoredRoomViewing(stored, roomRef);
    }

    /** The room that the viewing id names; null for an id that never was or that has ended. */
    async findViewedRoom(viewingId: string): Promise<RuntimeStateEntryValue<GroupRef> | null> {
        const stored = await this.findRow(VIEWED_ROOMS_NAMESPACE, toViewedRoomStorageKey(viewingId));
        return stored && canonicalStoredViewedRoom(stored);
    }

    private async findRow(namespace: string, key: string): Promise<RuntimeStateEntryValue<JsonWireValue> | null> {
        const selectors = [{ selectorId: namespace, kind: 'key' as const, namespace, key }];
        const selections = await this.runtime.readRuntimeStateBatch(selectors);
        const [stored] = toGroupStateReadBatchLiveSelections(selectors, selections, Date.now())
            .flatMap(({ entries }) => entries);
        return stored ?? null;
    }
}
