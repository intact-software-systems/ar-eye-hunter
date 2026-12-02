import { Either } from '../resilience/Either.ts';
import type { RallarValidationIssue } from './rallar-validation.ts';

export function decodePlainRecord(value: unknown): Either<string, object> {
    return !!value && typeof value === 'object' && !Array.isArray(value) &&
            Object.getPrototypeOf(value) === Object.prototype
        ? Either.ofRight(value)
        : Either.ofLeft('Expected an exact object');
}

export function requireRecord(value: unknown, label: string): Record<string, unknown> {
    if (decodePlainRecord(value).right === undefined) {
        throw new TypeError(`${label} must be an exact object`);
    }
    return value as Record<string, unknown>;
}

export function hasExactKeys(value: object, keys: readonly string[]): boolean {
    return Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

export function requireExactKeys(
    value: Readonly<Record<string, unknown>>,
    keys: readonly string[],
    label: string
): void {
    if (!hasExactKeys(value, keys)) {
        throw new TypeError(`${label} fields are invalid`);
    }
}

export interface RequireExactOptionalKeysInput {
    readonly value: Readonly<Record<string, unknown>>;
    readonly required: readonly string[];
    readonly optional: readonly string[];
    readonly label: string;
}

export function requireExactOptionalKeys(input: RequireExactOptionalKeysInput): void {
    const { value, required, optional, label } = input;
    const keys = Object.keys(value);
    if (
        required.some((key) => !keys.includes(key)) ||
        keys.some((key) => !required.includes(key) && !optional.includes(key))
    ) {
        throw new TypeError(`${label} fields are invalid`);
    }
}

export function requireString(value: unknown, label: string): asserts value is string {
    if (typeof value !== 'string' || value.length === 0) {
        throw new TypeError(`${label} must be a non-empty string`);
    }
}

export function requireEpoch(value: unknown, label: string): asserts value is number {
    if (!Number.isSafeInteger(value) || (value as number) < 0) {
        throw new TypeError(`${label} must be a non-negative safe integer`);
    }
}

export function requirePositiveInteger(value: unknown, label: string): void {
    if (!Number.isSafeInteger(value) || (value as number) <= 0) {
        throw new TypeError(`${label} must be a positive safe integer`);
    }
}

export function requireNullableEpoch(value: unknown, label: string): void {
    if (value !== null) {
        requireEpoch(value, label);
    }
}

export function requireOneOf<T extends string>(
    value: unknown,
    values: readonly T[],
    label: string
): T {
    if (typeof value !== 'string' || !values.includes(value as T)) {
        throw new TypeError(`${label} is invalid`);
    }
    return value as T;
}

/**
 * An own data property's number along `path`, never invoking an accessor: a field absent anywhere on the path (or `undefined`) reads
 * `absent`; a present value of another type, or a parent that is not a plain object, reads NaN, which a positive-integer check reports.
 */
export function getOwnNumber(source: object, path: readonly string[], absent: number): number {
    const [field, ...deeperPath] = path;
    if (field === undefined) {
        return Number.NaN;
    }
    const value = Object.getOwnPropertyDescriptor(source, field)?.value;
    if (value === undefined) {
        return absent;
    }
    if (deeperPath.length === 0) {
        return typeof value === 'number' ? value : Number.NaN;
    }
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? getOwnNumber(value, deeperPath, absent)
        : Number.NaN;
}

export namespace PositiveIntegerLimitsDecoding {
    /** `absent` is what a left-out field reads: NaN for a required field, which the check reports; else its default. */
    export interface Field {
        readonly code: string;
        readonly absent: number;
    }

    export interface Issue {
        readonly code: string;
        readonly message: string;
    }
}

/** How one limits object decodes: its fields in issue order, and the issues of a non-object and an unknown field. */
export interface PositiveIntegerLimitsDecoding<TLimits> {
    readonly fields: Readonly<Record<keyof TLimits & string, PositiveIntegerLimitsDecoding.Field>>;
    readonly notAnObject: PositiveIntegerLimitsDecoding.Issue;
    readonly unknownFieldMessage: string;
}

/**
 * A limits object whose every field is a positive safe integer. Every issue names its field under `path`: each field in
 * the table's order, then each field the table does not name.
 */
export function decodePositiveIntegerLimits<TLimits extends Readonly<Record<keyof TLimits, number>>>(
    value: unknown,
    path: string,
    decoding: PositiveIntegerLimitsDecoding<TLimits>
): Either<readonly RallarValidationIssue[], TLimits> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return Either.ofLeft([{ path, ...decoding.notAnObject }]);
    }
    const fields = Object.entries<PositiveIntegerLimitsDecoding.Field>(decoding.fields);
    const decoded = fields.map(([field, { absent }]) => [field, getOwnNumber(value, [field], absent)] as const);
    const issues = [
        ...decoded.flatMap(([field, limit], index) =>
            Number.isSafeInteger(limit) && limit >= 1
                ? []
                : [{
                    path: `${path}.${field}`,
                    code: fields[index][1].code,
                    message: 'Expected a positive safe integer.'
                }]
        ),
        ...Object.keys(value).filter((field) => !Object.hasOwn(decoding.fields, field)).map((field) => ({
            path: `${path}.${field}`,
            code: 'unknown-field',
            message: decoding.unknownFieldMessage
        }))
    ];
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight(Object.fromEntries(decoded) as TLimits);
}
