import {
    createTemporaryGameEnvironment,
    temporaryPlayerRoomPolicy
} from '../../api-v1/src/game/temporary-game-environment.ts';
import { beaconDescription, beaconScope } from '../public-description.ts';
import { sketchCapacity } from '../sketch.ts';
import { capacity } from '../trivia.ts';
import { sketchGame } from './sketch-game.ts';
import { triviaGame } from './trivia-game.ts';

Object.assign(
    process.env,
    createTemporaryGameEnvironment({
        origin: 'http://127.0.0.1:5282',
        port: 18282,
        bindings: [triviaGame.binding, sketchGame.binding],
        roomPoliciesByApplication: {
            [beaconScope.applicationId]: temporaryPlayerRoomPolicy(beaconDescription.capacity),
            [triviaGame.binding.applicationId]: temporaryPlayerRoomPolicy(capacity),
            [sketchGame.binding.applicationId]: temporaryPlayerRoomPolicy(sketchCapacity)
        }
    })
);
await import('./api.ts');
