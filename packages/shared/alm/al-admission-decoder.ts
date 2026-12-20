import { Either } from '../resilience/Either.ts';
import { toError } from '../resilience/to-error.ts';

/** Called once for each present record before it leaves the storage boundary. */
export type ALAdmissionDecoder<V> = (value: unknown, key: string) => V;

export class ALAdmissionCorruptionError extends Error {
    readonly key: string;

    constructor(key: string, cause: Error) {
        super(`Stored AL admission record is invalid at ${key}`, { cause });
        this.name = 'ALAdmissionCorruptionError';
        this.key = key;
    }
}

export function decodeALAdmissionValue<V>(
    value: unknown,
    key: string,
    decode: ALAdmissionDecoder<V>
): V {
    try {
        return decode(value, key);
    }
    catch (error) {
        throw toALAdmissionCorruptionError(key, toError(error));
    }
}

/** `decode` as a decoder whose refusal is a value: what `decodeALAdmissionValue` would throw is the verdict's left. */
export function toALAdmissionVerdictDecoder<V>(
    decode: ALAdmissionDecoder<V>
): ALAdmissionDecoder<Either<ALAdmissionCorruptionError, V>> {
    return (value, key) => {
        try {
            return Either.ofRight(decode(value, key));
        }
        catch (error) {
            return Either.ofLeft(toALAdmissionCorruptionError(key, toError(error)));
        }
    };
}

function toALAdmissionCorruptionError(key: string, error: Error): ALAdmissionCorruptionError {
    return error instanceof ALAdmissionCorruptionError ? error : new ALAdmissionCorruptionError(key, error);
}

/**
 * Runs a read of stored admission records for a reader that refuses one record and reads on: a record a decoder refused
 * is the read's left, and any other failure still rejects.
 */
export async function readALAdmissionVerdict<V>(
    read: () => Promise<V> | V
): Promise<Either<ALAdmissionCorruptionError, V>> {
    try {
        return Either.ofRight(await read());
    }
    catch (error) {
        if (error instanceof ALAdmissionCorruptionError) {
            return Either.ofLeft(error);
        }
        throw error;
    }
}
