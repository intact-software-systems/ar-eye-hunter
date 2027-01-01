import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomViewingRecord } from '@shared/api/room-viewing/room-viewing.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import { groupStateGroupStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    decodeStoredGroupStateValue,
    throwGroupStateIdentityCorruption
} from '../group-state/persistence/group-state-persistence-contracts.ts';
import type { JsonWireValue } from '../protocol/json-wire-identity.ts';

/** One row per room in which at least one player agreed. */
export const ROOM_VIEWINGS_NAMESPACE = 'group-state:room-viewings';

export function canonicalStoredRoomViewing(
    stored: RuntimeStateEntryValue<JsonWireValue>,
    roomRef: GroupRef
): RuntimeStateEntryValue<RoomViewingRecord> {
    const value = decodeStoredGroupStateValue({
        value: stored.value,
        ref: roomRef,
        storageKey: stored.entry.key,
        decode: decodeStoredRoomViewing,
        invalidValueMessage: 'Stored room viewing is invalid'
    });
    if (stored.entry.key !== groupStateGroupStorageKey(roomRef) || !isSameGroupRef(value.roomRef, roomRef)) {
        throwGroupStateIdentityCorruption(stored.entry.key, 'room viewing');
    }
    return { entry: stored.entry, value };
}

function decodeStoredRoomViewing(value: JsonWireValue): RoomViewingRecord {
    const stored = requireRecord(value, 'Stored room viewing');
    requireExactKeys(stored, ['roomRef', 'viewingId', 'agreedPrincipalIds'], 'Stored room viewing');
    requireString(stored.viewingId, 'Stored room viewing id');
    if (!Array.isArray(stored.agreedPrincipalIds) || stored.agreedPrincipalIds.length === 0) {
        throw new TypeError('Stored room viewing needs a player who agreed');
    }
    const agreedPrincipalIds = stored.agreedPrincipalIds.map((principalId: JsonWireValue) => {
        requireString(principalId, 'Stored room viewing player');
        return principalId;
    });
    if (new Set(agreedPrincipalIds).size !== agreedPrincipalIds.length) {
        throw new TypeError('Stored room viewing names a player twice');
    }
    return {
        roomRef: decodeExactGroupRef(stored.roomRef, 'Stored room viewing'),
        viewingId: stored.viewingId,
        agreedPrincipalIds
    };
}
