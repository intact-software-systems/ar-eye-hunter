import {
    createTemporaryGameEnvironment,
    temporaryPlayerRoomPolicy
} from '../api-v1/src/game/temporary-game-environment.ts';
import {
    beaconDescription,
    beaconScope,
    publicDescription as trivia,
    triviaRoom
} from './public-description.ts';

Object.assign(
    process.env,
    createTemporaryGameEnvironment({
        origin: 'http://127.0.0.1:5282',
        port: 18282,
        roomPoliciesByApplication: {
            [beaconScope.applicationId]: temporaryPlayerRoomPolicy(beaconDescription.capacity),
            [triviaRoom.scope.applicationId]: temporaryPlayerRoomPolicy(trivia.capacity)
        }
    })
);
