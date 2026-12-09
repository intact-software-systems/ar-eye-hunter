import type { ApiJsonObject } from '../api-json-value.ts';
import { requireEpoch, requireExactKeys, requirePositiveInteger, requireRecord } from '../exact-object-decoding.ts';
import { assertValidRallarJsonPayload } from '../rallar-validation.ts';

/** The latest application save the room's appointed director confirmed. */
export interface RoomCheckpoint {
    readonly revision: number;
    readonly value: ApiJsonObject;
}

export namespace RoomCheckpoint {
    export interface Save {
        readonly expectedDirectorEpoch: number;
        readonly expectedRevision: number;
        readonly value: ApiJsonObject;
    }

    /** The room's checkpoint, or null before its first save. */
    export interface Read {
        readonly checkpoint: RoomCheckpoint | null;
    }
}

export function assertOptionalRoomCheckpointSave(value: unknown): asserts value is RoomCheckpoint.Save | undefined {
    if (value === undefined) {
        return;
    }
    const save = requireRecord(value, 'Room checkpoint save');
    requireExactKeys(save, ['expectedDirectorEpoch', 'expectedRevision', 'value'], 'Room checkpoint save');
    requirePositiveInteger(save.expectedDirectorEpoch, 'Room director epoch');
    requireEpoch(save.expectedRevision, 'Room checkpoint revision');
    if (save.expectedRevision === Number.MAX_SAFE_INTEGER) {
        throw new TypeError('Room checkpoint revision exhausted.');
    }
    assertCheckpointValue(save.value);
}

export function decodeRoomCheckpoint(value: unknown): RoomCheckpoint {
    const checkpoint = requireRecord(value, 'Room checkpoint');
    requireExactKeys(checkpoint, ['revision', 'value'], 'Room checkpoint');
    requirePositiveInteger(checkpoint.revision, 'Room checkpoint revision');
    assertCheckpointValue(checkpoint.value);
    return { revision: checkpoint.revision, value: checkpoint.value };
}

export function decodeRoomCheckpointRead(value: unknown): RoomCheckpoint.Read {
    const read = requireRecord(value, 'Room checkpoint read');
    requireExactKeys(read, ['checkpoint'], 'Room checkpoint read');
    return { checkpoint: read.checkpoint === null ? null : decodeRoomCheckpoint(read.checkpoint) };
}

function assertCheckpointValue(value: unknown): asserts value is ApiJsonObject {
    const record = requireRecord(value, 'Room checkpoint value');
    assertValidRallarJsonPayload(record, { path: 'checkpoint.value' });
}
