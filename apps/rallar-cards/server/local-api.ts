import { createTemporaryGameEnvironment, serveTemporaryGame } from '../../api-v1/src/game/serve-temporary-game.ts';
import { heartsGame } from './hearts-game.ts';

Object.assign(
    process.env,
    createTemporaryGameEnvironment({
        binding: heartsGame.binding,
        origin: 'http://127.0.0.1:5381',
        port: 18381,
        capacity: 4,
        spectatorCapacity: 1
    })
);
await serveTemporaryGame(heartsGame);
