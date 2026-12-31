import type { CDPSession } from '@playwright/test';

import { isRoomRenewalPath, type WireExchange } from './wire-window.ts';

/** What the browser has told about a request that is still open. */
interface OpenRequest {
    readonly url: URL;
    readonly method: string;
    readonly sentBodyByteLength: number;
    sentHeaders: Readonly<Record<string, string>>;
    receivedHeaders: Readonly<Record<string, string>>;
    protocol: string | undefined;
    receivedBodyByteLength: number;
}

/** HTTP/2 sends a number for it, so every answer counts the same status line. */
const STATUS_LINE = 'HTTP/1.1 200 OK';

/**
 * Records what a page exchanges with the API over HTTP from the browser's own network events, because Playwright's request
 * events leave out the CORS preflights, the protocol and the size before compression.
 */
export class BrowserHttpRecorder {
    readonly #apiHost: string;
    readonly #openRequests = new Map<string, OpenRequest>();
    /** The headers as they travelled, which the browser may tell before the request or the answer they belong to. */
    readonly #travelledHeaders = new Map<string, Partial<Pick<OpenRequest, 'sentHeaders' | 'receivedHeaders'>>>();
    readonly #exchanges: Promise<WireExchange>[] = [];

    constructor(apiHost: string) {
        this.#apiHost = apiHost;
    }

    async start(session: CDPSession): Promise<void> {
        this.#recordRequests(session);
        this.#recordAnswers(session);
        this.#recordEnds(session);
        await session.send('Network.enable');
    }

    /** The exchanges that ended inside the span. */
    async readExchanges(fromMs: number, toMs: number): Promise<readonly WireExchange[]> {
        return (await Promise.all(this.#exchanges)).filter(({ atMs }) => atMs >= fromMs && atMs < toMs);
    }

    #recordRequests(session: CDPSession): void {
        session.on('Network.requestWillBeSent', ({ requestId, request }) => {
            const url = new URL(request.url);
            if (url.host === this.#apiHost) {
                this.#openRequests.set(requestId, {
                    url,
                    method: request.method,
                    sentBodyByteLength: Buffer.byteLength(request.postData ?? ''),
                    sentHeaders: request.headers,
                    receivedHeaders: {},
                    protocol: undefined,
                    receivedBodyByteLength: 0
                });
            }
        });
        session.on('Network.requestWillBeSentExtraInfo', ({ requestId, headers }) => {
            this.#travelledHeaders.set(requestId, { ...this.#travelledHeaders.get(requestId), sentHeaders: headers });
        });
    }

    #recordAnswers(session: CDPSession): void {
        session.on('Network.responseReceivedExtraInfo', ({ requestId, headers }) => {
            const travelled = this.#travelledHeaders.get(requestId);
            this.#travelledHeaders.set(requestId, { ...travelled, receivedHeaders: headers });
        });
        session.on('Network.responseReceived', ({ requestId, response }) => {
            const request = this.#openRequests.get(requestId);
            if (request !== undefined) {
                request.receivedHeaders = response.headers;
                request.protocol = response.protocol;
            }
        });
        session.on('Network.dataReceived', ({ requestId, dataLength }) => {
            const request = this.#openRequests.get(requestId);
            if (request !== undefined) {
                request.receivedBodyByteLength += dataLength;
            }
        });
    }

    #recordEnds(session: CDPSession): void {
        session.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => {
            this.#end(
                requestId,
                (sent, request) => readAnsweredExchange({ session, requestId, sent, request, encodedDataLength })
            );
        });
        session.on('Network.loadingFailed', ({ requestId }) => {
            this.#end(requestId, (sent) => Promise.resolve(sent));
        });
    }

    #end(requestId: string, readEnded: (sent: WireExchange, request: OpenRequest) => Promise<WireExchange>): void {
        const open = this.#openRequests.get(requestId);
        if (open !== undefined) {
            const request = { ...open, ...this.#travelledHeaders.get(requestId) };
            this.#exchanges.push(readEnded(toUnansweredExchange(request, Date.now()), request));
        }
        this.#openRequests.delete(requestId);
        this.#travelledHeaders.delete(requestId);
    }
}

interface AnsweredRequest {
    readonly session: CDPSession;
    readonly requestId: string;
    readonly sent: WireExchange;
    readonly request: OpenRequest;
    readonly encodedDataLength: number;
}

function toUnansweredExchange(request: OpenRequest, atMs: number): WireExchange {
    const { method, url } = request;
    const startLine = `${method} ${url.pathname}${url.search} HTTP/1.1`;
    return {
        atMs,
        path: url.pathname,
        kind: method === 'OPTIONS' ? 'preflight' : 'request',
        protocol: undefined,
        contentEncoding: undefined,
        receivedBytes: 0,
        sentBytes: computeHeaderByteLength(startLine, request.sentHeaders) + request.sentBodyByteLength,
        plainReceivedBytes: 0,
        listedSessionCount: undefined
    };
}

async function readAnsweredExchange(
    { session, requestId, sent, request, encodedDataLength }: AnsweredRequest
): Promise<WireExchange> {
    const contentEncoding = Object.entries(request.receivedHeaders)
        .find(([name]) => name.toLowerCase() === 'content-encoding')?.[1];
    const isRoomRenewal = sent.kind === 'request' && isRoomRenewalPath(sent.path);
    return {
        ...sent,
        protocol: request.protocol,
        contentEncoding,
        receivedBytes: encodedDataLength,
        plainReceivedBytes: computeHeaderByteLength(STATUS_LINE, request.receivedHeaders) +
            request.receivedBodyByteLength,
        listedSessionCount: isRoomRenewal ? await readListedSessionCount(session, requestId) : undefined
    };
}

/** The header as HTTP/1.1 writes it. The browser joins the values of a repeated name with line breaks. */
function computeHeaderByteLength(startLine: string, headers: Readonly<Record<string, string>>): number {
    const lines = Object.entries(headers)
        .filter(([name]) => !name.startsWith(':'))
        .flatMap(([name, values]) => values.split('\n').map((value) => `${name}: ${value}`));
    return Buffer.byteLength([startLine, ...lines, '', ''].join('\r\n'));
}

/** Undefined when the answer lists no sessions, as a refused renewal's does not. */
async function readListedSessionCount(session: CDPSession, requestId: string): Promise<number | undefined> {
    try {
        const { body, base64Encoded } = await session.send('Network.getResponseBody', { requestId });
        const text = base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body;
        const answer = JSON.parse(text) as { readonly activeSessions?: readonly object[]; } | null;
        return answer?.activeSessions?.length;
    }
    catch {
        return undefined;
    }
}
