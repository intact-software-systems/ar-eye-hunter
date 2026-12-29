import { serveTemporaryGame } from '../../api-v1/src/game/serve-temporary-game.ts';
import { heartsGame } from './hearts-game.ts';

await serveTemporaryGame(heartsGame);
