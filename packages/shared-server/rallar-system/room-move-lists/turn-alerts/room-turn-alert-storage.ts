import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef, PrincipalId } from '@shared/api/group-types.ts';
import { decodeEventAlertConsent, type EventAlertConsent } from '@shared/api/room-events/room-event-alerts.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import type { RuntimeStateGuardedBatchGuard } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type {
    RuntimeStateReadBatchKeySelector,
    RuntimeStateReadBatchPrefixSelector
} from '../../../runtime-state/read-batch/runtime-state-read-batch.ts';
import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry } from '../../../runtime-state/runtime-state-repository.ts';
import {
    groupStateChildStorageKey,
    groupStateGroupStorageKey
} from '../../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    decodeStoredGroupStateValue,
    throwGroupStateIdentityCorruption
} from '../../group-state/persistence/group-state-persistence-contracts.ts';
import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';

/** One row per room and player that wants alerts. It holds push endpoints, so it goes when the player leaves or the room ends. */
export const ROOM_TURN_ALERTS_NAMESPACE = 'group-state:room-turn-alerts';

export interface StoredRoomTurnAlerts {
    readonly roomRef: GroupRef;
    readonly principalId: PrincipalId;
    /** Never empty: a player without a device has no row. */
    readonly devices: readonly EventAlertConsent[];
}

export function roomTurnAlertsStorageKey(roomRef: GroupRef, principalId: PrincipalId): string {
    return groupStateChildStorageKey(roomRef, 'principal', principalId);
}

export type RoomTurnAlertsSelector = RuntimeStateReadBatchKeySelector | RuntimeStateReadBatchPrefixSelector;

export function toRoomTurnAlertsSelector(roomRef: GroupRef): RoomTurnAlertsSelector {
    return {
        selectorId: 'turn-alerts',
        kind: 'prefix',
        namespace: ROOM_TURN_ALERTS_NAMESPACE,
        keyPrefix: `${groupStateGroupStorageKey(roomRef)}:`
    };
}

export function toPlayerTurnAlertsSelector(roomRef: GroupRef, principalId: PrincipalId): RoomTurnAlertsSelector {
    return {
        selectorId: `turn-alerts:${principalId}`,
        kind: 'key',
        namespace: ROOM_TURN_ALERTS_NAMESPACE,
        key: roomTurnAlertsStorageKey(roomRef, principalId)
    };
}

export function canonicalStoredRoomTurnAlerts(
    stored: RuntimeStateEntryValue<JsonWireValue>,
    roomRef: GroupRef
): RuntimeStateEntryValue<StoredRoomTurnAlerts> {
    const value = decodeStoredGroupStateValue({
        value: stored.value,
        ref: roomRef,
        storageKey: stored.entry.key,
        decode: decodeStoredRoomTurnAlerts,
        invalidValueMessage: 'Stored room turn alerts are invalid'
    });
    if (
        stored.entry.key !== roomTurnAlertsStorageKey(roomRef, value.principalId) ||
        !isSameGroupRef(value.roomRef, roomRef)
    ) {
        throwGroupStateIdentityCorruption(stored.entry.key, 'room turn alerts');
    }
    return { entry: stored.entry, value };
}

/** The one write that stores these devices over what was observed; without a device the row goes. */
export function toRoomTurnAlertsGuard(
    { roomRef, principalId, devices }: StoredRoomTurnAlerts,
    observed: RuntimeStateEntry | null
): RuntimeStateGuardedBatchGuard {
    const identity = { namespace: ROOM_TURN_ALERTS_NAMESPACE, key: roomTurnAlertsStorageKey(roomRef, principalId) };
    if (observed !== null && devices.length === 0) {
        return { ...identity, operation: 'delete', expectedRevision: observed.revision };
    }
    const row = {
        ...identity,
        value: JSON.stringify({ roomRef, principalId, devices }),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    };
    return observed === null
        ? { ...row, operation: 'insert' }
        : { ...row, operation: 'update', expectedRevision: observed.revision };
}

function decodeStoredRoomTurnAlerts(value: JsonWireValue): StoredRoomTurnAlerts {
    const stored = requireRecord(value, 'Stored room turn alerts');
    requireExactKeys(stored, ['roomRef', 'principalId', 'devices'], 'Stored room turn alerts');
    requireString(stored.principalId, 'Stored room turn alert player');
    if (!Array.isArray(stored.devices) || stored.devices.length === 0) {
        throw new TypeError('Stored room turn alerts have no device');
    }
    const devices = stored.devices.map(decodeEventAlertConsent);
    if (devices.some((device) => device.principalId !== stored.principalId)) {
        throw new TypeError('Stored room turn alerts belong to another player');
    }
    return {
        roomRef: decodeExactGroupRef(stored.roomRef, 'Stored room turn alerts'),
        principalId: stored.principalId,
        devices
    };
}
