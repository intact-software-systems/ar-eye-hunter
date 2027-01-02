import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { requireEpoch, requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomViewingRecord } from '@shared/api/room-viewing/room-viewing.ts';
import { decodeAppChosenId } from '@shared/encoding/decode-app-chosen-id.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import { groupStateGroupStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    decodeStoredGroupStateValue,
    throwGroupStateIdentityCorruption
} from '../group-state/persistence/group-state-persistence-contracts.ts';
import type { JsonWireValue } from '../protocol/json-wire-identity.ts';

/** One row per room in which a member has agreed or withdrawn. */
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
    requireExactKeys(stored, ['roomRef', 'withdrawalCount', 'viewing'], 'Stored room viewing');
    requireEpoch(stored.withdrawalCount, 'Stored room viewing withdrawals');
    return {
        roomRef: decodeExactGroupRef(stored.roomRef, 'Stored room viewing'),
        withdrawalCount: stored.withdrawalCount,
        viewing: stored.viewing === null ? null : decodeStoredAgreements(stored.viewing)
    };
}

function decodeStoredAgreements(value: unknown): RoomViewingRecord.Viewing {
    const stored = requireRecord(value, 'Stored room viewing agreements');
    requireExactKeys(stored, ['viewingId', 'subjectId', 'agreements'], 'Stored room viewing agreements');
    requireString(stored.viewingId, 'Stored room viewing id');
    if (!Array.isArray(stored.agreements) || stored.agreements.length === 0) {
        throw new TypeError('Stored room viewing needs a player who agreed');
    }
    const agreements = stored.agreements.map(decodeStoredAgreement);
    if (new Set(agreements.map(({ principalId }) => principalId)).size !== agreements.length) {
        throw new TypeError('Stored room viewing names a player twice');
    }
    return {
        viewingId: stored.viewingId,
        subjectId: decodeAppChosenId(stored.subjectId, 'Stored room viewing subject'),
        agreements
    };
}

function decodeStoredAgreement(value: unknown): RoomViewingRecord.Agreement {
    const { principalId, participationKey, ...rest } = requireRecord(value, 'Stored room viewing agreement');
    requireExactKeys(rest, [], 'Stored room viewing agreement');
    requireString(principalId, 'Stored room viewing player');
    requireString(participationKey, 'Stored room viewing stay');
    return { principalId, participationKey };
}
