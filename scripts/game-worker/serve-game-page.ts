import type * as Cloudflare from '@cloudflare/workers-types/index.ts';

import { decodePageApiSettings } from '../../packages/shared-web/page-bundle/decode-page-api-settings.ts';

declare const Request: typeof Cloudflare.Request;
declare const Response: typeof Cloudflare.Response;
declare const fetch: typeof Cloudflare.fetch;
declare const GAME_API_TARGET: string;

export const upstream = GAME_API_TARGET;

interface Environment {
    readonly ASSETS: Cloudflare.Fetcher;
}

interface SocketRoute {
    readonly paths: ReadonlySet<string>;
    connect(request: Cloudflare.Request): Promise<Cloudflare.Response>;
}

export async function serveGamePage(request: Cloudflare.Request, env: Environment, sockets?: SocketRoute) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) {
        return new Response('Foreign origin', { status: 403 });
    }
    if (sockets?.paths.has(url.pathname)) {
        if (origin !== url.origin || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
            return new Response('WebSocket required', { status: 426 });
        }
        return sockets.connect(request);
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
    const settings = decodePageApiSettings(await response.json(), url);
    if (!settings) {
        return new Response('Invalid API configuration', { status: 502 });
    }
    return Response.json(settings, {
        headers: { 'Cache-Control': 'no-store' }
    });
}

export default {
    fetch(request: Cloudflare.Request, env: Environment) {
        return serveGamePage(request, env);
    }
};
