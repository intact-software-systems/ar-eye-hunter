import type { Browser, BrowserContext } from '@playwright/test';

import { WireByteProxy } from '../../../packages/shared-test/wire-meter/wire-byte-proxy.ts';
import type { WireMember } from '../../../packages/shared-test/wire-meter/wire-window.ts';
import type { Either } from '../../../packages/shared/resilience/Either.ts';
import { BROWSER_ARGUMENTS, type WireMeterApi } from './wire-meter-services.ts';

type ConnectionBytes = Pick<WireMember, 'connectionBytes' | 'httpConnectionBytes'>;

export interface MeteredContext {
    readonly context: BrowserContext;
    /** Left: why the bytes of the context's connections cannot be told. */
    readonly computeConnectionBytes: (window: WireByteProxy.WindowInput) => Either<string, ConnectionBytes>;
}

/** Opens browser contexts whose connections to one API are counted. */
export interface MeteredConnections {
    openContext(): Promise<MeteredContext>;
    close(): Promise<void>;
}

/** One proxy at the API's advertised address, which reads in each upgrade request whose WebSocket it is. */
export class PlainMeteredConnections implements MeteredConnections {
    readonly #browser: Browser;
    readonly #proxy: WireByteProxy;
    readonly #contexts: BrowserContext[] = [];

    private constructor(browser: Browser, proxy: WireByteProxy) {
        this.#browser = browser;
        this.#proxy = proxy;
    }

    static async open(browser: Browser, api: WireMeterApi): Promise<PlainMeteredConnections> {
        const proxy = await WireByteProxy.open({ listenPort: api.advertisedPort, upstreamPort: api.listenPort });
        return new PlainMeteredConnections(browser, proxy);
    }

    async openContext(): Promise<MeteredContext> {
        const context = await this.#browser.newContext();
        this.#contexts.push(context);
        return {
            context,
            computeConnectionBytes: (window) =>
                this.#proxy.computeByteLength(window)
                    .mapRight((connectionBytes) => ({ connectionBytes, httpConnectionBytes: null }))
        };
    }

    async close(): Promise<void> {
        await Promise.all(this.#contexts.map((context) => context.close()));
        await this.#proxy.close();
    }
}

/**
 * For an API behind TLS: a browser with a proxy of its own for each context, because nobody can read there whose a
 * connection is. The browser finds its proxy where it looks for the API.
 */
export class TlsMeteredConnections implements MeteredConnections {
    readonly #browser: Browser;
    readonly #apiPort: number;
    readonly #opened: { readonly browser: Browser; readonly proxy: WireByteProxy; }[] = [];

    constructor(browser: Browser, { advertisedPort }: WireMeterApi) {
        this.#browser = browser;
        this.#apiPort = advertisedPort;
    }

    async openContext(): Promise<MeteredContext> {
        const proxy = await WireByteProxy.open({ listenPort: 0, upstreamPort: this.#apiPort });
        const browser = await this.#browser.browserType().launch({
            args: [
                ...BROWSER_ARGUMENTS,
                // Caddy offers HTTP/3, and the proxy relays TCP.
                '--disable-quic',
                `--host-resolver-rules=MAP localhost:${this.#apiPort} 127.0.0.1:${proxy.port}`
            ]
        });
        this.#opened.push({ browser, proxy });
        return {
            context: await browser.newContext({ ignoreHTTPSErrors: true }),
            computeConnectionBytes: (window) =>
                proxy.computeTlsByteLengths(window)
                    .mapRight(({ webSocket, http }) => ({ connectionBytes: webSocket, httpConnectionBytes: http }))
        };
    }

    async close(): Promise<void> {
        await Promise.all(this.#opened.map(async ({ browser, proxy }) => {
            await browser.close();
            await proxy.close();
        }));
    }
}
