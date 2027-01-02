import { serveTemporaryGame } from '../../api-v1/src/game/serve-temporary-game.ts';
import { sketchGame } from './sketch-game.ts';

await serveTemporaryGame(sketchGame);
