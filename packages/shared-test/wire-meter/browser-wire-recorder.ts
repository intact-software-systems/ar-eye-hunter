import type { BrowserContext, Page, Request } from '@playwright/test';

import { Either } from '@shared/resilience/Either.ts';

import type { WireDirection, WireExchange, WireFrame, WireMember } from './wire-window.ts';

export namespace BrowserWireRecorder {
    export interface Input {
        readonly context: BrowserContext;
        readonly role: string;
        /** The host and port the pages reach the API on; traffic to any other host is left out. */
        readonly apiHost: string;
    }

    export interface SteadyConnection extends Pick<WireMember, 'earlierFrames' | 'frames'> {
        /** The path and query of the socket's URL. */
        readonly target: string;
    }
}

interface RecordedSocket {
    readonly target: string;
    readonly openedAtMs: number;
    readonly frames: WireFrame[];
    closedAtMs: number;
}

/** Records what the pages of one browser context exchange with the API, after the browser undid any compression. */
export class BrowserWireRecorder {
    readonly role: string;
    readonly #apiHost: string;
    readonly #sockets: RecordedSocket[] = [];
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

    /**
     * The one socket that was open to the API through the whole window. Left: why there is none, which makes the window
     * no steady one.
     */
    resolveSteadyConnection(fromMs: number, toMs: number): Either<string, BrowserWireRecorder.SteadyConnection> {
        const sockets = this.#sockets.filter(({ openedAtMs, closedAtMs }) => openedAtMs < toMs && closedAtMs >= fromMs);
        const isSteady = sockets.length === 1 && sockets[0].openedAtMs < fromMs && sockets[0].closedAtMs >= toMs;
        if (!isSteady) {
            return Either.ofLeft(
                `${this.role} did not keep one WebSocket open to the API: ${sockets.length} were open for a part of it.`
            );
        }
        const [{ target, frames }] = sockets;
        return Either.ofRight({
            target,
            earlierFrames: frames.filter(({ atMs }) => atMs < fromMs),
            frames: frames.filter(({ atMs }) => atMs >= fromMs && atMs < toMs)
        });
    }

    async readExchanges(fromMs: number, toMs: number): Promise<readonly WireExchange[]> {
        const exchanges = (await Promise.all(this.#exchanges)).filter((exchange) => exchange !== undefined);
        return exchanges.filter(({ atMs }) => atMs >= fromMs && atMs < toMs);
    }

    #recordSockets(page: Page): void {
        page.on('websocket', (socket) => {
            const { host, pathname, search } = new URL(socket.url());
            if (host !== this.#apiHost) {
                return;
            }
            const recorded: RecordedSocket = {
                target: pathname + search,
                openedAtMs: Date.now(),
                frames: [],
                closedAtMs: Infinity
            };
            this.#sockets.push(recorded);
            socket.on('close', () => {
                recorded.closedAtMs = Date.now();
            });
            socket.on('framereceived', ({ payload }) => recorded.frames.push(toFrame('received', payload)));
            socket.on('framesent', ({ payload }) => recorded.frames.push(toFrame('sent', payload)));
        });
    }
}

function toFrame(direction: WireDirection, payload: string | Buffer): WireFrame {
    return { atMs: Date.now(), direction, text: String(payload) };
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
