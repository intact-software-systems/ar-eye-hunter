import type * as Cloudflare from '@cloudflare/workers-types/index.ts';
import { DurableObject } from 'cloudflare:workers';
import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';
import { createTableHost } from '../server/create-table-host.ts';
import { EdgeSocket } from './edge-socket.ts';

declare const WebSocketPair: typeof Cloudflare.WebSocketPair;
declare const Request: typeof Cloudflare.Request;
declare const Response: typeof Cloudflare.Response;
declare const fetch: typeof Cloudflare.fetch;
declare const TABLE_API_TARGET: string;
const upstream = TABLE_API_TARGET;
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
    async fetch(request: Cloudflare.Request, env: Environment) {
        const url = new URL(request.url);
        const origin = request.headers.get('Origin');
        if (origin && origin !== url.origin) {
            return new Response('Foreign origin', { status: 403 });
        }
        if (sockets.has(url.pathname)) {
            if (origin !== url.origin || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
                return new Response('WebSocket required', { status: 426 });
            }
            return env.REFEREE.getByName('table').fetch(request);
        }
        if (!url.pathname.startsWith('/api/')) {
            return env.ASSETS.fetch(request);
        }
        const target = new URL(upstream);
        target.pathname = url.pathname;
        target.search = url.search;
        const forwarded = new Request(target, request);
        forwarded.headers.delete('cookie');
        forwarded.headers.delete('x-forwarded-for');
        forwarded.headers.delete('forwarded');
        const response = await fetch(forwarded, { redirect: 'manual' });
        if (url.pathname !== '/api/config' || !response.ok || request.method !== 'GET') {
            return response;
        }
        const settings = await response.json<ApiJsonValue>();
        if (!isApiJsonObject(settings)) {
            return new Response('Invalid API configuration', { status: 502 });
        }
        return Response.json({ ...settings, apiBaseUrl: url.origin, wsBaseUrl: 'wss://' + url.host }, {
            headers: { 'Cache-Control': 'no-store' }
        });
    }
};
