import type { GroupRef, PrincipalId } from '@shared/api/group-types.ts';

import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import { readLiveRoomRows, type RoomRowReader } from '../../room-players/read-live-room-rows.ts';
import {
    canonicalStoredRoomTurnAlerts,
    toPlayerTurnAlertsSelector,
    toRoomTurnAlertsSelector,
    type StoredRoomTurnAlerts
} from './room-turn-alert-storage.ts';

export class RoomTurnAlertRepository {
    private readonly runtime: RoomRowReader;

    constructor(runtime: RoomRowReader) {
        this.runtime = runtime;
    }

    async readRoom(roomRef: GroupRef): Promise<readonly RuntimeStateEntryValue<StoredRoomTurnAlerts>[]> {
        const stored = await readLiveRoomRows(this.runtime, [toRoomTurnAlertsSelector(roomRef)]);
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
            principalIds.map((principalId) => toPlayerTurnAlertsSelector(roomRef, principalId))
        );
        return stored.map((row) => canonicalStoredRoomTurnAlerts(row, roomRef));
    }
}
