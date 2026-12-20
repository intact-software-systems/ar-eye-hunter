import {
    decodePositiveIntegerLimits,
    type PositiveIntegerLimitsDecoding
} from '../../../../api/decode-positive-integer-limits.ts';
import type { RallarValidationIssue } from '../../../../api/rallar-validation.ts';
import type { Either } from '../../../../resilience/Either.ts';
import type { ALOrderedTrackRateLimits } from './al-ordered-track-rate.ts';

const ORDERED_TRACK_RATE_LIMITS_DECODING: PositiveIntegerLimitsDecoding<ALOrderedTrackRateLimits> = {
    fields: {
        sendsPerSecond: { code: 'invalid-sends-per-second', absent: Number.NaN },
        burst: { code: 'invalid-burst', absent: Number.NaN },
        roomTracks: { code: 'invalid-room-tracks', absent: Number.NaN }
    },
    notAnObject: {
        code: 'invalid-ordered-track-rate-limits',
        message: 'Expected an ordered track rate limits object.'
    },
    unknownFieldMessage: 'Expected only sendsPerSecond, burst and roomTracks.'
};

/** Every figure is required; every issue names its field under `path`, the place the caller read the limits from. */
export function decodeALOrderedTrackRateLimits(
    value: unknown,
    path: string
): Either<readonly RallarValidationIssue[], ALOrderedTrackRateLimits> {
    return decodePositiveIntegerLimits(value, path, ORDERED_TRACK_RATE_LIMITS_DECODING);
}
