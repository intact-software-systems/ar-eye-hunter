import { exceedsUtf8ByteLength } from '../encoding/compute-utf8-byte-length.ts';
import { Either } from '../resilience/Either.ts';

export interface JsonMessageRejection {
    readonly code: 'oversized' | 'malformed';
    readonly message: string;
}

/** Measures native wire data without parsing it or copying binary data. */
export function validateJsonMessageSize<T>(value: T, maxBytes: number): Either<JsonMessageRejection, T> {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
        return Either.ofLeft({
            code: 'malformed',
            message: 'JSON message byte limit must be a non-negative safe integer'
        });
    }
    let isOversized: boolean;
    if (typeof value === 'string') {
        isOversized = exceedsUtf8ByteLength(value, maxBytes);
    }
    else if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
        isOversized = value.byteLength > maxBytes;
    }
    else if (typeof Blob !== 'undefined' && value instanceof Blob) {
        isOversized = value.size > maxBytes;
    }
    else {
        return Either.ofLeft({ code: 'malformed', message: 'Expected native text or binary message data' });
    }
    return isOversized
        ? Either.ofLeft({ code: 'oversized', message: 'Serialized JSON message exceeds the byte limit' })
        : Either.ofRight(value);
}
