import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    type ALOrderedTrackRateLimits
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';

import { BlackBoxRallarConnectLimits } from './black-box-rallar-connect-limits.ts';

export class BlackBoxRallarOrderedTrackRate extends BlackBoxRallarConnectLimits<ALOrderedTrackRateLimits> {
    constructor() {
        super({
            defaults: AL_ORDERED_TRACK_RATE_LIMITS,
            readFromConfig: (config) => config.rallar.almOrderedTrackRate
        });
    }
}
