import type { RelicHuntersRuntime } from './game/relic-hunters-runtime.ts';

/**
 * A page may reload outside an expedition, in its lobby, once it is finished, or once the server holds this hunter's
 * plan for the round (D1116 Q6). A hunter still choosing, or watching a round's review, would drop out of it.
 */
export function isRelicReloadSafePoint(game: Pick<RelicHuntersRuntime.Connection, 'snapshot' | 'playerId'>): boolean {
    const { snapshot, playerId } = game;
    return snapshot === undefined || snapshot.phase === 'lobby' || snapshot.phase === 'finished' ||
        (playerId !== undefined && snapshot.submittedPlayerIds.includes(playerId));
}
