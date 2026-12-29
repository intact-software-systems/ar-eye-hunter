import { createTemporaryGameEnvironment, serveTemporaryGame } from '../../api-v1/src/game/serve-temporary-game.ts';
import { triviaGame } from './trivia-game.ts';

if (process.env.PARTY_LOCAL === 'true') {
    Object.assign(
        process.env,
        createTemporaryGameEnvironment({
            binding: triviaGame.binding,
            origin: 'http://127.0.0.1:5282',
            port: 18282,
            capacity: 6,
            spectatorCapacity: 1
        })
    );
}
await serveTemporaryGame(triviaGame);
