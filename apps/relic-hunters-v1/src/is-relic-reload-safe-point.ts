import type { RelicHuntersRuntime } from './game/relic-hunters-runtime.ts';

/**
 * A page may reload outside an expedition, in its lobby, or once the server holds this hunter's plan for the round
 * (D1116 Q6). A hunter still choosing, or watching a round's review, would drop out of it, and a finished expedition's
 * results stay on screen until the hunter leaves the room or a rematch begins (D1116 Q8).
 */
export function isRelicReloadSafePoint(game: Pick<RelicHuntersRuntime.Connection, 'snapshot' | 'playerId'>): boolean {
    const { snapshot, playerId } = game;
    return snapshot === undefined || snapshot.phase === 'lobby' ||
        (playerId !== undefined && snapshot.submittedPlayerIds.includes(playerId));
}
