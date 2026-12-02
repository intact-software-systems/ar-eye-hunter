import {
    decodePositiveIntegerLimits,
    type PositiveIntegerLimitsDecoding
} from '../../api/decode-positive-integer-limits.ts';
import type { RallarValidationIssue } from '../../api/rallar-validation.ts';
import type { Either } from '../../resilience/Either.ts';

export type ALPublicationStageLimit = 'streams' | 'staged-values' | 'staged-bytes';

/** What one session's publication stage holds at once, across its lanes (D477). */
export interface ALPublicationStageLimits {
    readonly maxStreams: number;
    readonly maxStagedValues: number;
    readonly maxStagedBytes: number;
}

/** Frozen: every session's stage shares it, and each report returns it to the facade's readers. */
export const AL_PUBLICATION_STAGE_LIMITS: ALPublicationStageLimits = Object.freeze({
    maxStreams: 64,
    maxStagedValues: 1_000,
    maxStagedBytes: 4 * 1024 * 1024
});

const PUBLICATION_STAGE_LIMITS_DECODING: PositiveIntegerLimitsDecoding<ALPublicationStageLimits> = {
    fields: {
        maxStreams: { code: 'invalid-max-streams', absent: Number.NaN },
        maxStagedValues: { code: 'invalid-max-staged-values', absent: Number.NaN },
        maxStagedBytes: { code: 'invalid-max-staged-bytes', absent: Number.NaN }
    },
    notAnObject: { code: 'invalid-publication-limits', message: 'Expected a publication stage limits object.' },
    unknownFieldMessage: 'Expected only maxStreams, maxStagedValues and maxStagedBytes.'
};

/** Every issue names its field under `path`, the place the caller read the limits from; every field is required. */
export function decodeALPublicationStageLimits(
    value: unknown,
    path: string
): Either<readonly RallarValidationIssue[], ALPublicationStageLimits> {
    return decodePositiveIntegerLimits(value, path, PUBLICATION_STAGE_LIMITS_DECODING);
}
