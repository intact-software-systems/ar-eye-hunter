// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { isApiAnswer, isTemporaryApiFailure } from '@shared-web/browser/api/read-api-view.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { AUTH_SESSION_STORAGE_KEY } from '@shared/api/api-config.ts';
import { resetAuthSessionStorage } from '@shared/api/auth.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import '../../setup-browser-indexeddb.ts';
import { NO_DECLARATIONS } from '../../shared/api/ws-topic-policy/ws-topic-policy-messages.ts';

vi.hoisted(() => {
    // The page's tab session reads the runtime's Web Locks as its modules load; happy-dom's navigator has none.
    const { locks } = process.getBuiltinModule('node:worker_threads');
    Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, get: () => locks });
});

const API_BASE_URL = 'https://api.example.test';

/** How the next sockets end before they open; one that is `held` stays as it is until its page closes it. */
let socketEnd: 'error' | 'close' | 'held' = 'error';

/** Never opens; a browser says no more about why than these events. */
class RefusedSocket extends EventTarget {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readyState = RefusedSocket.CONNECTING;

    constructor() {
        super();
        if (socketEnd !== 'held') {
            const end = socketEnd;
            setTimeout(() => {
                this.readyState = RefusedSocket.CLOSED;
                this.dispatchEvent(end === 'error' ? new Event(end) : new CloseEvent(end, { code: 1006 }));
            });
        }
    }

    close(): void {
        this.readyState = RefusedSocket.CLOSED;
    }
}

/** A server that lets a page connect up to its socket, except for the request that answers this status. */
function serveUpToSocket(refusal?: { readonly path: string; readonly status: number; readonly headers?: HeadersInit; }): void {
    vi.stubGlobal('fetch', async (url: string | URL) => {
        const { pathname } = new URL(String(url));
        if (refusal && pathname.includes(refusal.path)) {
            return new Response('', refusal);
        }
        switch (pathname) {
            case '/api/config':
                return Response.json({
                    apiBaseUrl: API_BASE_URL,
                    wsBaseUrl: 'wss://api.example.test',
                    endpoints: { createWs: '/ws' },
                    rtcReplacedLayoutOverlapMs: 15_000,
                    wsTopicPolicy: NO_DECLARATIONS,
                    serverPeerId: 'server'
                });
            case '/api/time':
                return Response.json({ serverPeerId: 'server', serverNowEpochMs: Date.now(), build: null });
            default:
                return Response.json({
                    ticket: 'ticket',
                    sessionId: rallar.session()?.sessionId,
                    expiresAtEpochMs: Date.now() + 60_000
                });
        }
    });
}

async function readConnectFailure(signal?: AbortSignal): Promise<Error> {
    return await rallar.start({ connect: true, signal }).then(() => {
        throw new Error('The page connected.');
    }, toError);
}

describe('why a page did not connect', () => {
    beforeEach(() => {
        socketEnd = 'error';
        configureTestCacheRepositories();
        rallar.configure({ apiBaseUrl: API_BASE_URL });
        localStorage.setItem(
            AUTH_SESSION_STORAGE_KEY,
            JSON.stringify({
                clientId: 'account-client',
                accessToken: 'account-token',
                username: 'anna',
                sessionId: crypto.randomUUID(),
                expiresAtEpochMs: Date.now() + 600_000
            })
        );
        vi.stubGlobal('WebSocket', RefusedSocket);
    });
    afterEach(async () => {
        await rallar.auth.endLocalSession();
        resetAuthSessionStorage();
        localStorage.clear();
        vi.unstubAllGlobals();
    });

    it('may pass when the socket did not open', async () => {
        serveUpToSocket();
        const failure = await readConnectFailure();
        expect(failure.message).toBe('WebSocket error. Type: error');
        expect(isTemporaryApiFailure(failure)).toBe(true);
    });

    it('may pass when the socket closed before it opened', async () => {
        socketEnd = 'close';
        serveUpToSocket();
        const failure = await readConnectFailure();
        expect(failure.message).toContain('WebSocket is closed. Code: 1006');
        expect(isTemporaryApiFailure(failure)).toBe(true);
    });

    it.each(['gives the connect up', 'disconnects'])('does not pass when the page itself %s', async (end) => {
        socketEnd = 'held';
        serveUpToSocket();
        const attempt = new AbortController();
        const failure = readConnectFailure(attempt.signal);
        await new Promise((resolve) => setTimeout(resolve, 50));
        if (end === 'disconnects') {
            await rallar.disconnect();
        }
        else {
            attempt.abort();
        }
        expect(isTemporaryApiFailure(await failure)).toBe(false);
    });

    it('says how long the server asks to wait when it limits the reads of its time', async () => {
        serveUpToSocket({ path: '/api/time', status: 429, headers: { 'Retry-After': '60' } });
        const { cause } = await readConnectFailure();
        expect(cause instanceof ApiHttpError && cause.headers?.get('Retry-After')).toBe('60');
    });

    it.each([408, 429, 502, 503])('may pass when the server time was answered with %d', async (status) => {
        serveUpToSocket({ path: '/api/time', status });
        const failure = await readConnectFailure();
        expect(failure.message).toBe(`Server clock request returned HTTP ${status}.`);
        expect(isTemporaryApiFailure(failure)).toBe(true);
    });

    it.each([401, 403, 404])('does not pass when the server time was answered with %d, which refuses no account', async (status) => {
        serveUpToSocket({ path: '/api/time', status });
        const failure = await readConnectFailure();
        expect(isTemporaryApiFailure(failure)).toBe(false);
        expect(isApiAnswer(failure, [401, 403, 404])).toBe(false);
    });

    it.each([401, 403, 404])('does not pass when the ticket for the socket was refused with %d', async (status) => {
        serveUpToSocket({ path: 'ticket', status });
        const failure = await readConnectFailure();
        expect(isTemporaryApiFailure(failure)).toBe(false);
        expect(isApiAnswer(failure, [status])).toBe(true);
    });
});
