import type * as Cloudflare from '@cloudflare/workers-types/index.ts';
import { DurableObject } from 'cloudflare:workers';

import { EdgeSocket } from '../../../scripts/game-worker/edge-socket.ts';
import { serveGamePage, upstream } from '../../../scripts/game-worker/serve-game-page.ts';

import { connectDisplay, createNightDisplay } from './night-display.ts';

declare const WebSocketPair: typeof Cloudflare.WebSocketPair;
declare const Response: typeof Cloudflare.Response;

export class DisplayWorker extends DurableObject {
    private readonly display = createNightDisplay(upstream);

    async fetch() {
        const pair = new WebSocketPair();
        pair[1].accept();
        this.display.expire();
        connectDisplay(new EdgeSocket(pair[1]), this.display);
        return new Response(null, { status: 101, webSocket: pair[0] });
    }
}

interface Environment {
    readonly ASSETS: Cloudflare.Fetcher;
    readonly DISPLAY: Cloudflare.DurableObjectNamespace<DisplayWorker>;
}

const paths = new Set(['/night-display']);

export default {
    fetch(request: Cloudflare.Request, env: Environment) {
        return serveGamePage(request, env, {
            paths,
            connect: (upgrade) => env.DISPLAY.getByName('night').fetch(upgrade)
        });
    }
};
