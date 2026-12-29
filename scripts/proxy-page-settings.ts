import type { PreviewServer, ViteDevServer } from 'vite';

import { decodePageApiSettings } from '../packages/shared-web/page-bundle/decode-page-api-settings.ts';

export function proxyPageSettings(server: PreviewServer | ViteDevServer, target: string) {
    server.middlewares.use(async (request, response, next) => {
        if (request.method !== 'GET' || request.url !== '/api/config') {
            return next();
        }
        const base = server.resolvedUrls?.local.find((value) => new URL(value).host === request.headers.host);
        if (!base) {
            return next();
        }
        try {
            const upstream = await fetch(new URL('/api/config', target), { redirect: 'error' });
            if (!upstream.ok) {
                return next();
            }
            const settings = decodePageApiSettings(await upstream.json(), new URL(base));
            if (!settings) {
                throw new TypeError('Invalid API configuration.');
            }
            response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
            response.end(JSON.stringify(settings));
        }
        catch (error) {
            next(error);
        }
    });
}
