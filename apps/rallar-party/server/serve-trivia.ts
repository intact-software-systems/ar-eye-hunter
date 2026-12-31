import {
    createTemporaryGameEnvironment,
    serveTemporaryGame,
    temporaryPlayerRoomPolicy
} from '../../api-v1/src/game/serve-temporary-game.ts';
import { sketchCapacity } from '../sketch.ts';
import { capacity } from '../trivia.ts';
import { sketchGame } from './sketch-game.ts';
import { triviaGame } from './trivia-game.ts';

const local = process.env.PARTY_LOCAL === 'true';
const sketch = process.env.RALLAR_PARTY_SKETCH === 'true' || local && process.env.RALLAR_PARTY_SKETCH === undefined;
if (local) {
    const trivia = {
        binding: triviaGame.binding,
        origin: 'http://127.0.0.1:5282',
        port: 18282,
        capacity,
        spectatorCapacity: 1
    } as const;
    Object.assign(process.env, createTemporaryGameEnvironment(trivia));
    if (sketch) {
        process.env.RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON = JSON.stringify([trivia.binding, sketchGame.binding]);
        process.env.RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON = JSON.stringify({
            [trivia.binding.applicationId]: temporaryPlayerRoomPolicy(trivia),
            [sketchGame.binding.applicationId]: temporaryPlayerRoomPolicy({
                capacity: sketchCapacity,
                spectatorCapacity: 1
            })
        });
    }
}
if (sketch) {
    await serveTemporaryGame(triviaGame, sketchGame);
}
else {
    await serveTemporaryGame(triviaGame);
}
