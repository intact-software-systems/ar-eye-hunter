import { encodeRuntimeStateJsonValue } from '../../../../runtime-state/runtime-state-json-store.ts';
import type { AuthPersistenceOperation } from '../auth-mutation-contracts.ts';

export interface AuthRuntimeWriteInput {
    readonly namespace: string;
    readonly key: string;
    readonly value: object;
    readonly expireAtEpochMs: number;
    readonly expectedRevision: number | null;
}

export function toAuthRuntimeWrite(input: AuthRuntimeWriteInput): AuthPersistenceOperation {
    const stored = {
        namespace: input.namespace,
        key: input.key,
        value: encodeRuntimeStateJsonValue(input.value),
        expireAtIsoTimestamp: new Date(input.expireAtEpochMs).toISOString()
    };
    return input.expectedRevision === null
        ? { ...stored, kind: 'insert', expectedRevision: null }
        : { ...stored, kind: 'update', expectedRevision: input.expectedRevision };
}

export function toAuthRuntimeDelete(
    entry: Readonly<{ namespace: string; key: string; revision: number; }>
): AuthPersistenceOperation {
    return { kind: 'delete', namespace: entry.namespace, key: entry.key, expectedRevision: entry.revision };
}
