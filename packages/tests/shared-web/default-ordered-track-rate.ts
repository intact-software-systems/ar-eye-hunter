import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    ALOrderedTrackRate
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';

/** A session ledger at the shipped figures, which no test that does not measure the track rate comes near. */
export function createDefaultOrderedTrackRate(): ALOrderedTrackRate {
    return new ALOrderedTrackRate(AL_ORDERED_TRACK_RATE_LIMITS);
}
