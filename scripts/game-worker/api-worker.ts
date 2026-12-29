import type * as Cloudflare from '@cloudflare/workers-types/index.ts';

import { serveGamePage, type GamePageEnvironment } from './serve-game-page.ts';

export default {
    fetch(request: Cloudflare.Request, env: GamePageEnvironment) {
        return serveGamePage(request, env);
    }
};
