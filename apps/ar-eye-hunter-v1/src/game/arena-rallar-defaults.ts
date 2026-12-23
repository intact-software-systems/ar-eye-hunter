import type { RallarDefaults } from '@shared-web/browser/rallar.ts';

import { GAME_COMBAT_LANE_ID } from './arena-contracts.ts';
import { ARENA_RALLAR_GAME_DATA_CHANNEL_LANES } from './rallar-game-match-adapter.ts';

/**
 * What every connection of the page starts from. The game's lanes belong here and not to one `start` call: a room join
 * or a send can connect the page again before `start` does, and such a connect reads only these defaults.
 */
export const ARENA_RALLAR_DEFAULTS: RallarDefaults = {
    applicationId: 'ar-eye-hunter',
    workspaceId: 'default',
    realtime: {
        laneId: GAME_COMBAT_LANE_ID,
        openTimeoutMs: 1000
    },
    rtc: {
        waitTimeoutMs: 1000,
        connectOnWait: true,
        dataChannelLanes: ARENA_RALLAR_GAME_DATA_CHANNEL_LANES
    }
};
