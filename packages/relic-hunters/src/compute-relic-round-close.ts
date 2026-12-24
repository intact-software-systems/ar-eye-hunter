import type { RelicGameState } from './model.ts';

/**
 * How long after its shown end a round still takes a plan. A page sends the plan a hunter chose but did not submit
 * only once the server's time is certainly over, so every such plan is late by the page's check, its clock's
 * uncertainty and the way to the server.
 */
export const RELIC_LATE_PLAN_MS = 5_000;

/** The server time from which a round may end without the plans it still lacks. Undefined for a round without a start. */
export function computeRelicRoundClose(
    round: Pick<RelicGameState, 'roundStartedAtEpochMs' | 'roundTimeLimitMs'>
): number | undefined {
    return round.roundStartedAtEpochMs === undefined
        ? undefined
        : round.roundStartedAtEpochMs + round.roundTimeLimitMs + RELIC_LATE_PLAN_MS;
}
