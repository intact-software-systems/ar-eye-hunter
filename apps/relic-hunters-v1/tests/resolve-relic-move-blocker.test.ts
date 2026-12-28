import { describe, expect, it } from 'vitest';

import { resolveRelicMoveBlocker } from '../src/game/hud/resolve-relic-move-blocker.ts';
import { playingTournamentSnapshot, relicSnapshot } from './relic-runtime-backend.ts';

describe('what keeps a player from moving together', () => {
    it('names Leave room to a competitor of a playing tournament match', () => {
        const snapshot = playingTournamentSnapshot('room-1', 'alice');

        expect(resolveRelicMoveBlocker({ participation: 'player', playerId: 'alice', snapshot }))
            .toBe('Finish or explicitly Leave room before confirming a move.');
    });

    it('keeps nobody who has no unfinished hunter', () => {
        const snapshot = relicSnapshot('room-1', 20);

        expect(resolveRelicMoveBlocker({ participation: 'player', playerId: 'alice-session', snapshot })).toBeNull();
    });
});
