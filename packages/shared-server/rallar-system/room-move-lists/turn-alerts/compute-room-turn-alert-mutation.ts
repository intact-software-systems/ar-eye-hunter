import {
    addDeviceConsent,
    hasDeviceCapacity,
    type EventAlertConsent,
    type EventPushSubscription
} from '@shared/api/room-events/room-event-alerts.ts';
import { isPresentRoomPlayer } from '@shared/api/room-move-lists/present-room-players.ts';
import type { RoomTurnAlertChange } from '@shared/api/room-move-lists/turn-alerts/room-turn-alert-change.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import { computeRuntimeStateGuardedBatchWrite } from '../../../runtime-state/guarded-batch/compute-runtime-state-guarded-batch-write.ts';
import type { RuntimeStateGuardedBatchWrite } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import {
    computeObservedGroupAuthority,
    type ObservedGroupAuthority
} from '../../group-state/persistence/aggregate/observed-group-authority.ts';
import { SESSIONS_NAMESPACE } from '../../group-state/persistence/group-state-runtime-namespaces.ts';
import type { RoomPresenceRead } from '../read-room-presence.ts';
import type { RoomTurnAlertCommand } from './room-turn-alert-command.ts';
import { toRoomTurnAlertsGuard, type StoredRoomTurnAlerts } from './room-turn-alert-storage.ts';

export interface RoomTurnAlertRead {
    readonly command: RoomTurnAlertCommand;
    readonly nowEpochMs: number;
    /** Read for an enabling only: a player can always withdraw its own consent. */
    readonly room: RoomPresenceRead | null;
    /** An enabling reads every player's row, a disabling only the caller's. */
    readonly stored: readonly RuntimeStateEntryValue<StoredRoomTurnAlerts>[];
}

export interface RoomTurnAlertMutation {
    /** Set for an enabling: a row that a concurrent departure has not read must lose to it through the room's row. */
    readonly enablingAuthority: ObservedGroupAuthority | null;
    readonly storage: RuntimeStateGuardedBatchWrite;
    readonly validBeforeEpochMs: number | null;
}

export interface ComputedRoomTurnAlertMutation {
    readonly outcome: RoomTurnAlertChange.Outcome;
    readonly mutation: RoomTurnAlertMutation | null;
}

export function computeRoomTurnAlertMutation(read: RoomTurnAlertRead): ComputedRoomTurnAlertMutation {
    const { change, principalId } = read.command;
    if (change.action === 'enable') {
        return computeEnabling(read, change.subscription);
    }
    const own = read.stored.find(({ value }) => value.principalId === principalId);
    return {
        outcome: { status: 'disabled' },
        mutation: computeDeviceRemoval(own, (device) => device.subscription.endpoint === change.endpoint)
    };
}

/** Null when the player has no such device. */
export function computeDeviceRemoval(
    stored: RuntimeStateEntryValue<StoredRoomTurnAlerts> | undefined,
    removes: (device: EventAlertConsent) => boolean
): RoomTurnAlertMutation | null {
    const devices = stored?.value.devices.filter((device) => !removes(device)) ?? [];
    return stored === undefined || devices.length === stored.value.devices.length ? null : {
        enablingAuthority: null,
        storage: computeRuntimeStateGuardedBatchWrite({
            guard: toRoomTurnAlertsGuard({ ...stored.value, devices }, stored.entry),
            effects: []
        }),
        validBeforeEpochMs: null
    };
}

function computeEnabling(read: RoomTurnAlertRead, subscription: EventPushSubscription): ComputedRoomTurnAlertMutation {
    const { command, nowEpochMs, room, stored } = read;
    const { roomRef, principalId } = command;
    const session = room?.sessions.find(({ value }) => value.sessionId === command.sessionId);
    if (room === null || session === undefined || !isPresentRoomPlayer(room.group.snapshot, command, nowEpochMs)) {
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
        mutation: {
            enablingAuthority: computeObservedGroupAuthority({
                group: room.group,
                observations: [{ namespace: SESSIONS_NAMESPACE, key: session.entry.key, entry: session.entry }]
            }),
            storage: computeRuntimeStateGuardedBatchWrite({
                guard: toRoomTurnAlertsGuard({ roomRef, principalId, devices: enabled }, own?.entry ?? null),
                effects: stored.flatMap((row) => row === own ? [] : toHandedOverDevice(row, subscription))
            }),
            validBeforeEpochMs: Math.min(
                session.value.expiresAtEpochMs,
                room.group.snapshot.group.expiresAtEpochMs ?? NEVER_EXPIRE_AT_TIMESTAMP
            )
        }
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
