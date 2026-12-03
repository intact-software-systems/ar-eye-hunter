import { Either } from '../resilience/Either.ts';
import { getOwnNumber } from './exact-object-decoding.ts';
import type { RallarValidationIssue } from './rallar-validation.ts';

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
