import { createTemporaryGameEnvironment, serveTemporaryGame } from '../../api-v1/src/game/serve-temporary-game.ts';
import { ranks, suits } from '../src/hearts/hearts-rules.ts';
import { heartsGame } from './hearts-game.ts';
import type { Match } from './hearts-match.ts';

const directory = process.env.RALLAR_PGLITE_DATA_DIR;
const key = process.env.RALLAR_AUTH_CREDENTIAL_SECRET;
if (!directory || !key) {
    throw new Error('Run through the Hearts recovery test');
}
Object.assign(
    process.env,
    createTemporaryGameEnvironment({
        binding: heartsGame.binding,
        origin: 'http://127.0.0.1:5381',
        port: 18381,
        capacity: 4,
        spectatorCapacity: 1
    }),
    { RALLAR_AUTH_CREDENTIAL_SECRET: key, RALLAR_SQL_BACKEND: 'pglite-file' }
);

// After passing the first three cards to the left each player holds a single suit.
const order = ranks.flatMap((rank, i) => suits.map((suit, j) => (i < 3 ? suits[(j + 1) % 4] : suit) + rank));
await serveTemporaryGame<Match>({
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
});
