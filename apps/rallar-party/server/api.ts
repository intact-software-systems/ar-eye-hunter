import { serveTemporaryGame } from '../../api-v1/src/game/serve-temporary-game.ts';
import { beaconGame } from './beacon-game.ts';
import { sketchGame } from './sketch-game.ts';
import { triviaGame } from './trivia-game.ts';

await serveTemporaryGame(triviaGame, sketchGame, beaconGame);
