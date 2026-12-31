import { serveTemporaryGame } from '../../api-v1/src/game/serve-temporary-game.ts';
import { eightsGame } from './eights-game.ts';
import { heartsGame } from './hearts-game.ts';

if (process.env.RALLAR_CARDS_EIGHTS === 'true') {
    await serveTemporaryGame(heartsGame, eightsGame);
}
else {
    await serveTemporaryGame(heartsGame);
}
