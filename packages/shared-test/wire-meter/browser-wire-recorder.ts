import type { BrowserContext, Page } from '@playwright/test';

import { Either } from '@shared/resilience/Either.ts';

import { BrowserHttpRecorder } from './browser-http-recorder.ts';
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
    readonly #http: BrowserHttpRecorder;
    readonly #httpStarts: Promise<void>[] = [];

    /** Create it before the context opens a page: a socket that is already open is not recorded. */
    constructor({ context, role, apiHost }: BrowserWireRecorder.Input) {
        this.role = role;
        this.#apiHost = apiHost;
        this.#http = new BrowserHttpRecorder(apiHost);
        context.on('page', (page) => {
            this.#recordSockets(page);
            this.#httpStarts.push(context.newCDPSession(page).then((session) => this.#http.start(session)));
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
        await Promise.all(this.#httpStarts);
        return await this.#http.readExchanges(fromMs, toMs);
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
