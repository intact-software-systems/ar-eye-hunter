import type { RelicHuntersRuntime } from './game/relic-hunters-runtime.ts';
import { isRelicDisconnected } from './game/runtime/is-relic-disconnected.ts';

/**
 * A page may reload outside an expedition, in its lobby, or once the server holds this hunter's plan for the round
 * (D1116 Q6). A hunter still choosing, or watching a round's review, would drop out of it, and a finished expedition's
 * results stay on screen until the hunter leaves the room or a rematch begins (D1116 Q8). A tab that is disconnected or
 * rejoining does not reload: a reload takes the connection from another tab, and connects no hidden page.
 */
export function isRelicReloadSafePoint(
    game: Pick<RelicHuntersRuntime.Connection, 'snapshot' | 'playerId' | 'connectionState'>
): boolean {
    const { snapshot, playerId, connectionState } = game;
    if (isRelicDisconnected(connectionState)) {
        return false;
    }
    return snapshot === undefined || snapshot.phase === 'lobby' ||
        (playerId !== undefined && snapshot.submittedPlayerIds.includes(playerId));
}
