import type * as Cloudflare from '@cloudflare/workers-types/index.ts';
import { DurableObject } from 'cloudflare:workers';
import { EdgeSocket } from '../../../scripts/game-worker/edge-socket.ts';
import { serveGamePage, upstream } from '../../../scripts/game-worker/serve-game-page.ts';
import { createTableHost } from '../server/create-table-host.ts';

declare const WebSocketPair: typeof Cloudflare.WebSocketPair;
declare const Response: typeof Cloudflare.Response;
const sockets = new Set([
    '/table-play',
    '/table-offers',
    '/table-round',
    '/table-tournament',
    '/table-display',
    '/table-station'
]);

export class TableReferee extends DurableObject {
    private readonly host = createTableHost(upstream);

    async fetch(request: Cloudflare.Request) {
        const pair = new WebSocketPair();
        pair[1].accept();
        this.host.connect(new EdgeSocket(pair[1]), new URL(request.url).pathname);
        return new Response(null, { status: 101, webSocket: pair[0] });
    }
}

interface Environment {
    REFEREE: Cloudflare.DurableObjectNamespace<TableReferee>;
    ASSETS: Cloudflare.Fetcher;
}

export default {
    fetch(request: Cloudflare.Request, env: Environment) {
        return serveGamePage(request, env, {
            paths: sockets,
            connect: (upgrade) => env.REFEREE.getByName('table').fetch(upgrade)
        });
    }
};
