import { chromium, type Browser } from 'playwright';

export interface PilotSession {
    connect(): Promise<Browser>;
    close(): Promise<void>;
}

interface CloudflareSessionConfig {
    readonly accountId: string;
    readonly apiToken: string;
    readonly signal: AbortSignal;
    readonly request: (url: string, options: RequestInit & { signal: AbortSignal; }) => Promise<Response>;
}

export async function launchCloudflare(config: CloudflareSessionConfig): Promise<PilotSession> {
    const endpoint = 'https://api.cloudflare.com/client/v4/accounts/' + config.accountId +
        '/browser-run/devtools/browser';
    const headers = { Authorization: 'Bearer ' + config.apiToken };
    const response = await config.request(endpoint + '?keep_alive=60000', {
        headers,
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.any([config.signal, AbortSignal.timeout(30000)])
    });
    if (!response.ok) {
        throw new Error('Cloudflare HTTP ' + response.status);
    }
    const body = await response.json();
    const id = body?.sessionId ?? body?.result?.sessionId;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
        throw new Error('Invalid Cloudflare session');
    }
    const url = endpoint + '/' + id;
    let browser: Browser | undefined;
    return {
        connect: async () => {
            browser = await chromium.connectOverCDP(url.replace('https:', 'wss:'), { headers, timeout: 20000 });
            return browser;
        },
        close: async () => {
            try {
                await browser?.close();
            }
            finally {
                const deleted = await config.request(url, {
                    headers,
                    method: 'DELETE',
                    redirect: 'error',
                    signal: AbortSignal.timeout(5000)
                });
                if (!deleted.ok && deleted.status !== 404) {
                    throw new Error('Cloudflare session deletion failed');
                }
            }
        }
    };
}
