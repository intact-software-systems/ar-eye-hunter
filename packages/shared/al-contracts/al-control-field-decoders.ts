import { AL_MESSAGE_RESOURCE_LIMITS } from './al-message-resource-limits.ts';

/**
 * The field decoders every AL control payload is read with: a closed plain record, a bounded identifier, a safe
 * non-negative integer and a dense bounded array, each refusing by `TypeError`, the control codec's one refusal.
 */

export interface ControlRecord {
    readonly [key: string]: unknown;
}

export function isControlRecord(value: unknown): value is ControlRecord {
    return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

export function decodeControlRecord(
    value: unknown,
    required: readonly string[],
    optional: readonly string[] = []
): ControlRecord {
    if (!isControlRecord(value)) {
        throw new TypeError('Control value must be a plain record');
    }
    const issues = validateControlRecordFields(value, required, optional);
    if (issues.length > 0) {
        throw new TypeError(issues[0]);
    }
    return value;
}

/** A closed record: only `required` and `optional` keys, each an enumerable data property, every required key present. */
export function validateControlRecordFields(
    record: ControlRecord,
    required: readonly string[],
    optional: readonly string[]
): readonly string[] {
    const allowed = [...required, ...optional];
    const issues = new Set<string>();
    const keys: string[] = [];
    for (const key of Reflect.ownKeys(record)) {
        if (typeof key !== 'string' || !allowed.includes(key)) {
            issues.add('Control value has unknown fields');
            continue;
        }
        const descriptor = Object.getOwnPropertyDescriptor(record, key);
        if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
            issues.add('Control fields must be enumerable data properties');
        }
        keys.push(key);
    }
    if (required.some((key) => !keys.includes(key))) {
        issues.add('Control value is missing mandatory fields');
    }
    return [...issues];
}

export function decodeControlIdentifier(
    value: unknown,
    label: string,
    maximumCharacters: number = AL_MESSAGE_RESOURCE_LIMITS.routeIdCharacters
): string {
    if (
        typeof value !== 'string' || value.length === 0 ||
        value.length > maximumCharacters
    ) {
        throw new TypeError(`${label} is invalid`);
    }
    return value;
}

export function decodeControlNumber(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) {
        throw new TypeError(`${label} is invalid`);
    }
    return value;
}

export function decodeControlIdentifierArray(value: unknown, label: string): readonly string[] {
    const entries = readControlArrayEntries(value, AL_MESSAGE_RESOURCE_LIMITS.collectionEntries, label);
    const result: string[] = [];
    for (const entry of entries) {
        result.push(decodeControlIdentifier(entry, label));
    }
    return result;
}

export function readControlArrayEntries(value: unknown, limit: number, label: string): readonly unknown[] {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > limit) {
        throw new TypeError(`${label} is invalid or exceeds its entry limit`);
    }
    const result: unknown[] = [];
    const keys = Reflect.ownKeys(value);
    if (keys.length !== value.length + 1) {
        throw new TypeError(`${label} must contain dense data entries`);
    }
    for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, index);
        if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
            throw new TypeError(`${label} must contain dense data entries`);
        }
        result.push(descriptor.value);
    }
    return result;
}
