import {
    decodePositiveIntegerLimits,
    type PositiveIntegerLimitsDecoding
} from '../../api/decode-positive-integer-limits.ts';
import type { RallarValidationIssue } from '../../api/rallar-validation.ts';
import type { Either } from '../../resilience/Either.ts';
import {
    AL_VOLATILE_SESSION_MAX_AGE_MS,
    AL_VOLATILE_SESSION_MAX_TRACKS,
    type ALVolatileSessionLimits
} from './al-volatile-session-budget.ts';

const VOLATILE_SESSION_LIMITS_DECODING: PositiveIntegerLimitsDecoding<ALVolatileSessionLimits> = {
    fields: {
        maxAdmissions: { code: 'invalid-max-admissions', absent: Number.NaN },
        maxBytes: { code: 'invalid-max-bytes', absent: Number.NaN },
        maxAgeMs: { code: 'invalid-max-age-ms', absent: AL_VOLATILE_SESSION_MAX_AGE_MS },
        maxTracks: { code: 'invalid-max-tracks', absent: AL_VOLATILE_SESSION_MAX_TRACKS }
    },
    notAnObject: { code: 'invalid-volatile-limits', message: 'Expected a volatile session limits object.' },
    unknownFieldMessage: 'Expected only maxAdmissions, maxBytes, maxAgeMs and maxTracks.'
};

/** The count and byte bounds are required; an age or track bound left out reads its constant (D179). Issues name `path`. */
export function decodeALVolatileSessionLimits(
    value: unknown,
    path: string
): Either<readonly RallarValidationIssue[], ALVolatileSessionLimits> {
    return decodePositiveIntegerLimits(value, path, VOLATILE_SESSION_LIMITS_DECODING);
}
