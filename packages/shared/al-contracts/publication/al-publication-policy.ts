import { getOwnNumber } from '../../api/exact-object-decoding.ts';
import type { RallarValidationIssue } from '../../api/rallar-validation.ts';
import { Either } from '../../resilience/Either.ts';

export interface ALPublicationDrainBudget {
    readonly messages: number;
    readonly bytes: number;
}

/** What a live channel declares: there is no product default for any field (D466). */
export interface ALPublicationPolicy {
    readonly cadenceMs: number;
    /** The slowest pace the application accepts while the path is full; absent, the cadence never changes. */
    readonly slowestCadenceMs?: number;
    readonly retainNewest: number;
    readonly drain: ALPublicationDrainBudget;
}

export const AL_PUBLICATION_POLICY_LIMITS = {
    maxCadenceMs: 60_000,
    maxRetainNewest: 64,
    maxDrainMessages: 64,
    /** Below every live envelope, so a smaller budget could never send one. */
    minDrainBytes: 512,
    maxDrainBytes: 4 * 1024 * 1024
} as const;

export function validateALPublicationPolicy(policy: ALPublicationPolicy): readonly RallarValidationIssue[] {
    return [
        validateField(policy.cadenceMs, {
            path: '$.publication.cadenceMs',
            code: 'invalid-cadence-ms',
            minimum: 1,
            limit: AL_PUBLICATION_POLICY_LIMITS.maxCadenceMs
        }),
        policy.slowestCadenceMs === undefined ? undefined : validateField(policy.slowestCadenceMs, {
            path: '$.publication.slowestCadenceMs',
            code: 'invalid-slowest-cadence-ms',
            minimum: policy.cadenceMs,
            limit: AL_PUBLICATION_POLICY_LIMITS.maxCadenceMs
        }),
        validateField(policy.retainNewest, {
            path: '$.publication.retainNewest',
            code: 'invalid-retain-newest',
            minimum: 1,
            limit: AL_PUBLICATION_POLICY_LIMITS.maxRetainNewest
        }),
        validateField(policy.drain.messages, {
            path: '$.publication.drain.messages',
            code: 'invalid-drain-messages',
            minimum: 1,
            limit: AL_PUBLICATION_POLICY_LIMITS.maxDrainMessages
        }),
        validateField(policy.drain.bytes, {
            path: '$.publication.drain.bytes',
            code: 'invalid-drain-bytes',
            minimum: AL_PUBLICATION_POLICY_LIMITS.minDrainBytes,
            limit: AL_PUBLICATION_POLICY_LIMITS.maxDrainBytes
        })
    ].filter((issue) => issue !== undefined);
}

/** A missing or non-number field becomes NaN, which `validateALPublicationPolicy` reports at that field's path. */
export function decodeALPublicationPolicy(
    value: unknown
): Either<readonly RallarValidationIssue[], ALPublicationPolicy> {
    if (!isObject(value)) {
        return Either.ofLeft([{
            path: '$.publication',
            code: 'invalid-publication',
            message: 'Expected a publication policy object.'
        }]);
    }
    const policy: ALPublicationPolicy = {
        cadenceMs: getOwnNumber(value, ['cadenceMs'], Number.NaN),
        ...('slowestCadenceMs' in value && value.slowestCadenceMs !== undefined
            ? { slowestCadenceMs: getOwnNumber(value, ['slowestCadenceMs'], Number.NaN) }
            : {}),
        retainNewest: getOwnNumber(value, ['retainNewest'], Number.NaN),
        drain: {
            messages: getOwnNumber(value, ['drain', 'messages'], Number.NaN),
            bytes: getOwnNumber(value, ['drain', 'bytes'], Number.NaN)
        }
    };
    const issues = validateALPublicationPolicy(policy);
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight(policy);
}

interface ALPublicationFieldRule {
    readonly path: string;
    readonly code: string;
    readonly minimum: number;
    readonly limit: number;
}

function validateField(value: number, rule: ALPublicationFieldRule): RallarValidationIssue | undefined {
    if (Number.isSafeInteger(value) && value >= rule.minimum && value <= rule.limit) {
        return undefined;
    }
    return {
        path: rule.path,
        code: rule.code,
        message: `Expected a safe integer from ${rule.minimum} to ${rule.limit}.`
    };
}

function isObject(value: unknown): value is object {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
