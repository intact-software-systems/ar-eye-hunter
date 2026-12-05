/**
 * A payload resource as an AL message carries it: the value's JSON text. A payload limit counts its UTF-8 bytes, so a
 * sender that measures a value before it builds the message measures this text. The page's own payload check,
 * `validateRallarJsonPayload`, counts the same `JSON.stringify` text without calling this function.
 */
export function toALPayloadResource<TPayload>(value: TPayload): string {
    return JSON.stringify(value);
}
