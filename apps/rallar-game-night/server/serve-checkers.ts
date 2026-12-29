import { serveTemporaryGame } from '../../api-v1/src/game/serve-temporary-game.ts';
import { checkersCourt } from '../../rallar-table/server/checkers-court.ts';

await serveTemporaryGame(checkersCourt);
