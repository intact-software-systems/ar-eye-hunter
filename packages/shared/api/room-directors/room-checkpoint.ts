import type { ApiJsonObject } from '../api-json-value.ts';
import { requireEpoch, requireExactKeys, requirePositiveInteger, requireRecord } from '../exact-object-decoding.ts';
import { assertValidRallarJsonPayload } from '../rallar-validation.ts';

/** One host-confirmed application save, recovered with the room snapshot. */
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
}

function assertCheckpointValue(value: unknown): asserts value is ApiJsonObject {
    const record = requireRecord(value, 'Room checkpoint value');
    assertValidRallarJsonPayload(record, { path: 'checkpoint.value' });
}

export function assertOptionalRoomCheckpointSave(value: unknown): asserts value is RoomCheckpoint.Save | undefined {
    if (value === undefined) return;
    const save = requireRecord(value, 'Room checkpoint save');
    requireExactKeys(save, ['expectedDirectorEpoch', 'expectedRevision', 'value'], 'Room checkpoint save');
    requirePositiveInteger(save.expectedDirectorEpoch, 'Room director epoch');
    requireEpoch(save.expectedRevision, 'Room checkpoint revision');
    if (save.expectedRevision === Number.MAX_SAFE_INTEGER) throw new TypeError('Room checkpoint revision exhausted.');
    assertCheckpointValue(save.value);
}

export function validatedRoomCheckpointFields(group: object): readonly string[] {
    if (!('checkpoint' in group)) return [];
    const saved = requireRecord(group.checkpoint, 'Room checkpoint');
    requireExactKeys(saved, ['revision', 'value'], 'Room checkpoint');
    requirePositiveInteger(saved.revision, 'Room checkpoint revision');
    assertCheckpointValue(saved.value);
    return ['checkpoint'];
}
