import { serveTemporaryGame } from '../../api-v1/src/game/serve-temporary-game.ts';
import { eightsGame } from './eights-game.ts';
import { heartsGame } from './hearts-game.ts';
import { localEnvironment } from './local-environment.ts';

Object.assign(process.env, localEnvironment);
await serveTemporaryGame(heartsGame, eightsGame);
