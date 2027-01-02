import { randomBytes } from 'node:crypto';
import { generateVAPIDKeys } from 'web-push';

import '../../../local-api.ts';
import { testPushPrefix } from './prepare-device.ts';

interface ApiServeOptions {
    /** No response once a request became a WebSocket. */
    fetch(request: Request, server: object): Promise<Response | undefined>;
}

declare const Bun: { serve(options: ApiServeOptions): object; };

// Playwright supplies two simulated exits through its loopback proxy.
if (process.env.TABLE_NEARBY === 'true') {
    process.env.RALLAR_NEARBY_JSON = JSON.stringify({
        scopes: [{ applicationId: 'rallar-table', workspaceId: 'default' }],
        policy: {
            mode: 'trusted-proxy',
            trustedProxyAddresses: ['127.0.0.1', '::1'],
            secret: randomBytes(32).toString('hex')
        }
    });
    allowTestAddressHeader();
}

// The Playwright API captures fetch at startup. Keep signing and dispatch real up to the network boundary.
const localFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    if (method === 'POST' && url.href.startsWith(testPushPrefix)) {
        return new Response(null, { status: 201 });
    }
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
        throw new Error('External request blocked by Table browser tests.');
    }
    return localFetch(input, init);
};

process.env.RALLAR_WEB_PUSH_VAPID_JSON = JSON.stringify({
    ...generateVAPIDKeys(),
    subject: 'mailto:table-tests@example.com'
});

/**
 * The page calls the API directly to find a table nearby, and a test gives each page its internet address in
 * `x-forwarded-for`. A browser sends that header to another origin only when the API's CORS answer names it.
 */
function allowTestAddressHeader(): void {
    const serve = Bun.serve;
    Object.assign(Bun, {
        serve: ({ fetch, ...options }: ApiServeOptions) =>
            serve({
                ...options,
                async fetch(request, server) {
                    const response = await fetch(request, server);
                    if (request.method === 'OPTIONS') {
                        response?.headers.append('access-control-allow-headers', 'x-forwarded-for');
                    }
                    return response;
                }
            })
    });
}
