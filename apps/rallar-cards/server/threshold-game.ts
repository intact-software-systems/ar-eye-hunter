import type { TemporaryGame } from '@shared-server/game/temporary-game.ts';

import { ranks, suits } from '../src/hearts/hearts-rules.ts';
import { heartsGame } from './hearts-game.ts';
import type { Match } from './hearts-match.ts';

// After passing the first three cards to the left each player holds a single suit.
const order = ranks.flatMap((rank, i) => suits.map((suit, j) => (i < 3 ? suits[(j + 1) % 4] : suit) + rank));
export const thresholdGame: TemporaryGame<Match> = {
    ...heartsGame,
    compute(turn, action, facts) {
        if (turn.state) {
            return heartsGame.compute(turn, action, facts);
        }
        return heartsGame.compute(turn, action, { id: 'threshold', order }).mapRight((match) => ({
            ...match,
            scores: [0, 75, 76, 77]
        }));
    }
};
