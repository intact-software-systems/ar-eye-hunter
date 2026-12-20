import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    type ALOrderedTrackRateReport
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';

/** The ordered track block of a page at the shipped figures that holds no room track. */
export const IDLE_ORDERED_TRACK_RATE_REPORT: ALOrderedTrackRateReport = {
    ...AL_ORDERED_TRACK_RATE_LIMITS,
    roomTracksHeld: 0
};
