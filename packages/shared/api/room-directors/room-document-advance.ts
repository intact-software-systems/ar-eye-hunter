import { isApiJsonObject, type ApiJsonValue } from '../api-json-value.ts';

/** Advance exactly one generation and atomically publish what its next writer needs to open it. */
export interface RoomDocumentAdvance {
    readonly expectedDirectorEpoch: number;
    readonly expectedGeneration: number;
    readonly checkpoint: ApiJsonValue;
}

export function assertRoomDocumentAdvance(value: ApiJsonValue): void {
    if (!isApiJsonObject(value) || Object.keys(value).length !== 3 || !Object.hasOwn(value, 'checkpoint') ||
        typeof value.expectedGeneration !== 'number' || !Number.isSafeInteger(value.expectedGeneration) ||
        value.expectedGeneration < 0 || value.expectedGeneration >= Number.MAX_SAFE_INTEGER ||
        typeof value.expectedDirectorEpoch !== 'number' || !Number.isSafeInteger(value.expectedDirectorEpoch) ||
        value.expectedDirectorEpoch < 1) {
        throw new TypeError('Document advance requires a generation, director epoch and checkpoint.');
    }
    if (new TextEncoder().encode(JSON.stringify(value.checkpoint)).byteLength > 16 * 1024) {
        throw new TypeError('Room document checkpoint exceeds 16 KiB.');
    }
}
