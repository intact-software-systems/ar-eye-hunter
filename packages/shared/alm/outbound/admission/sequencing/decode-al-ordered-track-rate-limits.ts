import { getOwnNumber } from '../../../../api/exact-object-decoding.ts';
import type { RallarValidationIssue } from '../../../../api/rallar-validation.ts';
import { Either } from '../../../../resilience/Either.ts';
import type { ALOrderedTrackRateLimits } from './al-ordered-track-rate.ts';

const LIMIT_FIELD_CODES: Readonly<Record<keyof ALOrderedTrackRateLimits, string>> = {
    sendsPerSecond: 'invalid-sends-per-second',
    burst: 'invalid-burst'
};

/**
 * Both figures are required. Every issue names its field under `path`, the place the caller read the limits from; a
 * missing or non-number field becomes NaN, which is reported at that field's path.
 */
export function decodeALOrderedTrackRateLimits(
    value: unknown,
    path: string
): Either<readonly RallarValidationIssue[], ALOrderedTrackRateLimits> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return Either.ofLeft([{
            path,
            code: 'invalid-ordered-track-rate-limits',
            message: 'Expected an ordered track rate limits object.'
        }]);
    }
    const limits: ALOrderedTrackRateLimits = {
        sendsPerSecond: getOwnNumber(value, ['sendsPerSecond'], Number.NaN),
        burst: getOwnNumber(value, ['burst'], Number.NaN)
    };
    const issues = [...validateLimitFields(limits, path), ...validateKnownFields(value, path)];
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight(limits);
}

function validateLimitFields(limits: ALOrderedTrackRateLimits, path: string): readonly RallarValidationIssue[] {
    return (['sendsPerSecond', 'burst'] as const).flatMap((field) =>
        Number.isSafeInteger(limits[field]) && limits[field] >= 1
            ? []
            : [{
                path: `${path}.${field}`,
                code: LIMIT_FIELD_CODES[field],
                message: 'Expected a positive safe integer.'
            }]
    );
}

function validateKnownFields(value: object, path: string): readonly RallarValidationIssue[] {
    return Object.keys(value).filter((field) => !Object.hasOwn(LIMIT_FIELD_CODES, field)).map((field) => ({
        path: `${path}.${field}`,
        code: 'unknown-field',
        message: 'Expected only sendsPerSecond and burst.'
    }));
}
