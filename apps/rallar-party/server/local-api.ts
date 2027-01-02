import {
    createTemporaryGameEnvironment,
    temporaryPlayerRoomPolicy
} from '../../api-v1/src/game/temporary-game-environment.ts';
import {
    beaconDescription,
    beaconScope,
    publicDescription as trivia,
    triviaRoom
} from '../public-description.ts';
import { sketchCapacity } from '../sketch.ts';
import { sketchGame } from './sketch-game.ts';

Object.assign(
    process.env,
    createTemporaryGameEnvironment({
        origin: 'http://127.0.0.1:5282',
        port: 18282,
        bindings: [sketchGame.binding],
        roomPoliciesByApplication: {
            [beaconScope.applicationId]: temporaryPlayerRoomPolicy(beaconDescription.capacity),
            [triviaRoom.scope.applicationId]: temporaryPlayerRoomPolicy(trivia.capacity),
            [sketchGame.binding.applicationId]: temporaryPlayerRoomPolicy(sketchCapacity)
        }
    })
);
await import('./api.ts');
