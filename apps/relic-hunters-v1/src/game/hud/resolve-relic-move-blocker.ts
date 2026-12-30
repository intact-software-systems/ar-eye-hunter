import { hasUnfinishedRelicParticipation } from '@relic-hunters/mod.ts';

import type { RelicHuntersRuntime } from '../relic-hunters-runtime.ts';
import { toRelicLeaveControl } from '../runtime/unfinished-expedition-refusal.ts';

/** Why this player cannot propose or confirm moving together now, or null. */
export function resolveRelicMoveBlocker(
    { participation, playerId, snapshot }: Pick<
        RelicHuntersRuntime.Connection,
        'participation' | 'playerId' | 'snapshot'
    >
): string | null {
    if (participation === 'spectator') {
        return 'Spectators stay. Join as player before proposing or confirming a move.';
    }
    return hasUnfinishedRelicParticipation(snapshot, playerId)
        ? `Finish or explicitly ${toRelicLeaveControl(snapshot)} before confirming a move.`
        : null;
}
