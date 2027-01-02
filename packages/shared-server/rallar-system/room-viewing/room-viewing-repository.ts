import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomViewingRecord } from '@shared/api/room-viewing/room-viewing.ts';

import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import { groupStateGroupStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { readLiveRoomRows, type LiveRoomRow, type RoomRowReader } from '../room-players/read-live-room-rows.ts';
import {
    canonicalStoredRoomViewing,
    canonicalStoredViewedRoom,
    ROOM_VIEWINGS_NAMESPACE,
    toViewedRoomStorageKey,
    VIEWED_ROOMS_NAMESPACE
} from './room-viewing-storage.ts';

export class RoomViewingRepository {
    private readonly runtime: RoomRowReader;

    constructor(runtime: RoomRowReader) {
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

    private async findRow(namespace: string, key: string): Promise<LiveRoomRow | null> {
        const [stored] = await readLiveRoomRows(this.runtime, [{ selectorId: namespace, kind: 'key', namespace, key }]);
        return stored ?? null;
    }
}
