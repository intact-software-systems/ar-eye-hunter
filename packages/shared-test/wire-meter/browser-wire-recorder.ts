import type { BrowserContext, Page, Request } from '@playwright/test';

import type { WireDirection, WireExchange, WireFrame } from './wire-window.ts';

export namespace BrowserWireRecorder {
    export interface Input {
        readonly context: BrowserContext;
        readonly role: string;
        /** The host and port the pages reach the API on; traffic to any other host is left out. */
        readonly apiHost: string;
    }

    export interface Recording {
        readonly frames: readonly WireFrame[];
        readonly exchanges: readonly WireExchange[];
    }
}

/** Records what the pages of one browser context exchange with the API, after the browser undid any compression. */
export class BrowserWireRecorder {
    readonly role: string;
    readonly #apiHost: string;
    readonly #socketTargets: string[] = [];
    readonly #frames: WireFrame[] = [];
    readonly #exchanges: Promise<WireExchange | undefined>[] = [];

    /** Create it before the context opens a page: a socket that is already open is not recorded. */
    constructor({ context, role, apiHost }: BrowserWireRecorder.Input) {
        this.role = role;
        this.#apiHost = apiHost;
        context.on('page', (page) => this.#recordSockets(page));
        context.on('requestfinished', (request) => {
            if (new URL(request.url()).host === this.#apiHost) {
                this.#exchanges.push(readExchange(request, Date.now()));
            }
        });
    }

    /** The path and query of each socket the context opened to the API, newest last. */
    getSocketTargets(): readonly string[] {
        return [...this.#socketTargets];
    }

    async readRecording(fromMs: number, toMs: number): Promise<BrowserWireRecorder.Recording> {
        const isInWindow = ({ atMs }: { readonly atMs: number; }) => atMs >= fromMs && atMs < toMs;
        const exchanges = (await Promise.all(this.#exchanges)).filter((exchange) => exchange !== undefined);
        return { frames: this.#frames.filter(isInWindow), exchanges: exchanges.filter(isInWindow) };
    }

    #recordSockets(page: Page): void {
        page.on('websocket', (socket) => {
            const { host, pathname, search } = new URL(socket.url());
            if (host !== this.#apiHost) {
                return;
            }
            this.#socketTargets.push(pathname + search);
            socket.on('framereceived', ({ payload }) => this.#recordFrame('received', payload));
            socket.on('framesent', ({ payload }) => this.#recordFrame('sent', payload));
        });
    }

    #recordFrame(direction: WireDirection, payload: string | Buffer): void {
        this.#frames.push({ atMs: Date.now(), direction, text: String(payload) });
    }
}

/** Undefined for a request whose page closed before its sizes were read. */
async function readExchange(request: Request, atMs: number): Promise<WireExchange | undefined> {
    try {
        const sizes = await request.sizes();
        return {
            atMs,
            path: new URL(request.url()).pathname,
            receivedBytes: sizes.responseBodySize + sizes.responseHeadersSize,
            sentBytes: sizes.requestBodySize + sizes.requestHeadersSize
        };
    }
    catch {
        return undefined;
    }
}
