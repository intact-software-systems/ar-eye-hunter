import { createTemporaryGameEnvironment } from '../../api-v1/src/game/temporary-game-environment.ts';
import { sketchCapacity } from '../sketch.ts';
import { capacity } from '../trivia.ts';
import { sketchGame } from './sketch-game.ts';
import { triviaGame } from './trivia-game.ts';

Object.assign(
    process.env,
    createTemporaryGameEnvironment({
        origin: 'http://127.0.0.1:5282',
        port: 18282,
        rooms: [
            { binding: triviaGame.binding, capacity, spectatorCapacity: 1 },
            { binding: sketchGame.binding, capacity: sketchCapacity, spectatorCapacity: 1 }
        ]
    })
);
await import('./api.ts');
