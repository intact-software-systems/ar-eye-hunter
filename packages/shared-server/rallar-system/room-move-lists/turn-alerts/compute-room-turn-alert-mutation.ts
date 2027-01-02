import { isPresentRoomPlayer } from '@shared/api/group-presence/present-room-players.ts';
import {
    addDeviceConsent,
    hasDeviceCapacity,
    type EventAlertConsent,
    type EventPushSubscription
} from '@shared/api/room-events/room-event-alerts.ts';
import type { RoomTurnAlertChange } from '@shared/api/room-move-lists/turn-alerts/room-turn-alert-change.ts';

import { computeRuntimeStateGuardedBatchWrite } from '../../../runtime-state/guarded-batch/compute-runtime-state-guarded-batch-write.ts';
import type { RuntimeStateGuardedBatchWrite } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { computeRuntimeStateObservations } from '../../../runtime-state/observation/runtime-state-observation.ts';
import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import type { RoomWithSessions } from '../../room-players/read-room-with-sessions.ts';
import type { RoomPlayerCommand } from '../../room-players/room-player-command.ts';
import {
    computeSilentRoomPlayerMutation,
    type ComputedRoomPlayerChange
} from '../../room-players/room-player-mutation.ts';
import { toRoomTurnAlertsGuard, type StoredRoomTurnAlerts } from './room-turn-alert-storage.ts';

export interface RoomTurnAlertRead {
    readonly command: RoomPlayerCommand<RoomTurnAlertChange>;
    readonly nowEpochMs: number;
    /** Read for an enabling only: a player can always withdraw its own consent. */
    readonly room: RoomWithSessions | null;
    /** An enabling reads every player's row, a disabling only the caller's. */
    readonly stored: readonly RuntimeStateEntryValue<StoredRoomTurnAlerts>[];
}

export function computeRoomTurnAlertMutation(
    read: RoomTurnAlertRead
): ComputedRoomPlayerChange<RoomTurnAlertChange.Outcome> {
    const { change, principalId } = read.command;
    if (change.action === 'enable') {
        return computeEnabling(read, change.subscription);
    }
    const own = read.stored.find(({ value }) => value.principalId === principalId);
    const removal = computeDeviceRemoval(own, (device) => device.subscription.endpoint === change.endpoint);
    return {
        outcome: { status: 'disabled' },
        mutation: removal && {
            roomFence: null,
            storage: { creation: null, batch: removal, inserts: [] },
            authority: computeRuntimeStateObservations([]),
            outbox: [],
            validBeforeEpochMs: null
        }
    };
}

/** Null when the player has no such device. */
export function computeDeviceRemoval(
    stored: RuntimeStateEntryValue<StoredRoomTurnAlerts> | undefined,
    removes: (device: EventAlertConsent) => boolean
): RuntimeStateGuardedBatchWrite | null {
    const devices = stored?.value.devices.filter((device) => !removes(device)) ?? [];
    return stored === undefined || devices.length === stored.value.devices.length
        ? null
        : computeRuntimeStateGuardedBatchWrite({
            guard: toRoomTurnAlertsGuard({ ...stored.value, devices }, stored.entry),
            effects: []
        });
}

function computeEnabling(
    read: RoomTurnAlertRead,
    subscription: EventPushSubscription
): ComputedRoomPlayerChange<RoomTurnAlertChange.Outcome> {
    const { command, nowEpochMs, room, stored } = read;
    const { roomRef, principalId } = command;
    if (room === null || !isPresentRoomPlayer(room.group.snapshot, command, nowEpochMs)) {
        return { outcome: { status: 'refused', code: 'not-present-player' }, mutation: null };
    }
    const own = stored.find(({ value }) => value.principalId === principalId);
    const devices = own?.value.devices ?? [];
    if (!hasDeviceCapacity(devices, { principalId, subscription })) {
        return { outcome: { status: 'refused', code: 'too-many-devices' }, mutation: null };
    }
    // The row's own revision starts again after a deletion, and an earlier alert must never match a later consent.
    const revision = Math.max(nowEpochMs, ...devices.map((device) => device.revision + 1));
    const enabled = addDeviceConsent(devices, { principalId, subscription, revision });
    if (enabled === devices) {
        return { outcome: { status: 'enabled' }, mutation: null };
    }
    return {
        outcome: { status: 'enabled' },
        mutation: computeSilentRoomPlayerMutation({
            command,
            room,
            needsPresence: true,
            // A row that a concurrent departure has not read must lose to it through the room's row.
            fencesRoom: true,
            guard: toRoomTurnAlertsGuard({ roomRef, principalId, devices: enabled }, own?.entry ?? null),
            effects: stored.flatMap((row) => row === own ? [] : toHandedOverDevice(row, subscription)),
            outbox: []
        })
    };
}

/** A device tells one player of a room: whoever enabled it last. */
function toHandedOverDevice(
    { entry, value }: RuntimeStateEntryValue<StoredRoomTurnAlerts>,
    { endpoint }: EventPushSubscription
) {
    const devices = value.devices.filter((device) => device.subscription.endpoint !== endpoint);
    return devices.length === value.devices.length
        ? []
        : [{ effectId: `handed-over:${entry.key}`, ...toRoomTurnAlertsGuard({ ...value, devices }, entry) }];
}
