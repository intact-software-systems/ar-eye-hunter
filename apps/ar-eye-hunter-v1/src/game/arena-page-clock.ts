import {
    createRallarGameMatchClock,
    type CreateRallarGameMatchClockInput
} from '@shared-web/game/match/rallar-game-match-clock.ts';

/** The page's three times, one of each for its network code and its scene. */
export interface ArenaPageClock {
    /** The match's time, the server's: whatever a match, a player or another page is dated or judged by (D1207). */
    readonly nowMatchEpochMs: () => number;
    /** The device's own date, for what stays on this page and must notice that the device slept or its clock moved. */
    readonly nowDeviceEpochMs: () => number;
    /** Elapsed time, for a duration on this page: it never steps and never stands still while the page plays. */
    readonly nowMonotonicMs: () => number;
}

export function createDefaultArenaPageClock(server: CreateRallarGameMatchClockInput['server']): ArenaPageClock {
    const nowDeviceEpochMs = () => Date.now();
    const nowMonotonicMs = () => performance.now();
    const match = createRallarGameMatchClock({ server, nowMonotonicMs, nowDeviceEpochMs });
    return { nowMatchEpochMs: () => match.nowEpochMs(), nowDeviceEpochMs, nowMonotonicMs };
}
