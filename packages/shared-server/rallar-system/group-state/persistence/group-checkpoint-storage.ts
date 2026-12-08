import { requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeRoomCheckpoint, type RoomCheckpoint } from '@shared/api/room-directors/room-checkpoint.ts';

import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';
import { decodeGroupStateGroupStorageKey } from './aggregate/group-aggregate-storage-keys.ts';
import {
    assertGroupRefIdentity,
    decodeStoredGroupStateKey,
    decodeStoredGroupStateValue
} from './group-state-persistence-contracts.ts';

export const GROUP_CHECKPOINTS_NAMESPACE = 'group-state:room-checkpoints';

/** The room's latest director save, kept in its own row so the group record and its deltas never carry it. */
export interface StoredGroupCheckpoint extends GroupRef {
    readonly checkpoint: RoomCheckpoint;
}

/** The physical slot, stored scope and requested room must all agree before a save is compared or served. */
export function canonicalStoredGroupCheckpoint(
    stored: RuntimeStateEntryValue<JsonWireValue>,
    expected: GroupRef
): RuntimeStateEntryValue<StoredGroupCheckpoint> {
    const ref = decodeStoredGroupStateKey(stored.entry.key, decodeGroupStateGroupStorageKey);
    assertGroupRefIdentity(ref, expected, stored.entry.key);
    const value = decodeStoredGroupStateValue({
        value: stored.value,
        ref,
        storageKey: stored.entry.key,
        decode: decodeStoredGroupCheckpoint,
        invalidValueMessage: 'Stored room checkpoint is invalid'
    });
    assertGroupRefIdentity(value, ref, stored.entry.key);
    return { entry: stored.entry, value };
}

function decodeStoredGroupCheckpoint(value: JsonWireValue): StoredGroupCheckpoint {
    const stored = requireRecord(value, 'Stored room checkpoint');
    requireExactKeys(stored, ['applicationId', 'workspaceId', 'groupId', 'checkpoint'], 'Stored room checkpoint');
    requireString(stored.applicationId, 'Room checkpoint application');
    requireString(stored.workspaceId, 'Room checkpoint workspace');
    requireString(stored.groupId, 'Room checkpoint group');
    return {
        applicationId: stored.applicationId,
        workspaceId: stored.workspaceId,
        groupId: stored.groupId,
        checkpoint: decodeRoomCheckpoint(stored.checkpoint)
    };
}
