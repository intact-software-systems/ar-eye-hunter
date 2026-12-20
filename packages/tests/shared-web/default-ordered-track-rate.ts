import { computeALOutboundTrackHoldMs, normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    ALOrderedTrackRate,
    type ALOrderedTrackRateLimits
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';

/** The hold a page's ledger takes from its outbound stores' default retention: an hour. */
export const DEFAULT_ROOM_TRACK_HOLD_MS = computeALOutboundTrackHoldMs(normalizeALRuntimeStoreRetention());

/** A session ledger at the shipped figures, which no test that does not measure the track rate comes near. */
export function createDefaultOrderedTrackRate(): ALOrderedTrackRate {
    return createOrderedTrackRateAt(AL_ORDERED_TRACK_RATE_LIMITS);
}

/** A session ledger at `limits`, holding room tracks as a page does. */
export function createOrderedTrackRateAt(limits: ALOrderedTrackRateLimits): ALOrderedTrackRate {
    return new ALOrderedTrackRate({
        limits,
        roomTrackHoldMs: DEFAULT_ROOM_TRACK_HOLD_MS,
        heldRoomTracks: new LatestRepository<string, true>({ evictsPerWindow: 0 })
    });
}
