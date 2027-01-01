import type { GroupRef, PrincipalId } from '@shared/api/group-types.ts';

import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import { groupStateGroupStorageKey } from '../../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { readLiveRoomRows, type RoomRowReader } from '../read-live-room-rows.ts';
import {
    canonicalStoredRoomTurnAlerts,
    ROOM_TURN_ALERTS_NAMESPACE,
    roomTurnAlertsStorageKey,
    type StoredRoomTurnAlerts
} from './room-turn-alert-storage.ts';

export class RoomTurnAlertRepository {
    private readonly runtime: RoomRowReader;

    constructor(runtime: RoomRowReader) {
        this.runtime = runtime;
    }

    async readRoom(roomRef: GroupRef): Promise<readonly RuntimeStateEntryValue<StoredRoomTurnAlerts>[]> {
        const stored = await readLiveRoomRows(this.runtime, [{
            selectorId: 'turn-alerts',
            kind: 'prefix',
            namespace: ROOM_TURN_ALERTS_NAMESPACE,
            keyPrefix: `${groupStateGroupStorageKey(roomRef)}:`
        }]);
        return stored.map((row) => canonicalStoredRoomTurnAlerts(row, roomRef));
    }

    async readPlayers(
        roomRef: GroupRef,
        principalIds: readonly PrincipalId[]
    ): Promise<readonly RuntimeStateEntryValue<StoredRoomTurnAlerts>[]> {
        if (principalIds.length === 0) {
            return [];
        }
        const stored = await readLiveRoomRows(
            this.runtime,
            principalIds.map((principalId, index) => ({
                selectorId: `turn-alerts:${index}`,
                kind: 'key',
                namespace: ROOM_TURN_ALERTS_NAMESPACE,
                key: roomTurnAlertsStorageKey(roomRef, principalId)
            }))
        );
        return stored.map((row) => canonicalStoredRoomTurnAlerts(row, roomRef));
    }
}
