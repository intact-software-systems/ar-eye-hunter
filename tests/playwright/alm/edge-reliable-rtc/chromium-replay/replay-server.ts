import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { WebSocketServer } from 'ws';

import { toError } from '@shared/resilience/to-error.ts';

import { SIMULATED_API_ORIGIN } from '../room-bench/simulated-server.ts';
import type { ReplayScripts } from './bundle-replay-scripts.ts';
import { toNotesOf, type PageRecording } from './page-recording.ts';
import type { SocketCounts } from './page-replay.ts';
import type { ApiAnswer, RecordedApi } from './recorded-api.ts';
import { createSocketCounts, RecordedSocket } from './recorded-socket.ts';
import type { ReplayClock } from './replay-clock.ts';
import { HANDSHAKE_PATH, type HandshakeInput, type HandshakeStep } from './replay-pages-contract.ts';

/** The server writes the body anew, so what says how it was written is not passed on. */
const TRANSFER_HEADERS: readonly string[] = ['content-length', 'content-encoding', 'transfer-encoding'];

export interface ReplayServerInput {
    readonly recording: PageRecording;
    readonly api: RecordedApi;
    readonly clock: ReplayClock;
    readonly scripts: ReplayScripts;
    /** Does one step of a handshake at the neighbours' page. */
    readonly shakeHands: (step: HandshakeStep, input: HandshakeInput) => Promise<object | undefined>;
}

/** Serves the two pages and is, for the measured one, the API that the bench's page had. */
export class ReplayServer {
    readonly socketCounts: SocketCounts = createSocketCounts();
    readonly failedHandshakes: string[] = [];
    private readonly input: ReplayServerInput;
    private readonly server: Server;
    /** The recorded answer to the question for the server's clock, asked whenever a page is unsure. */
    private readonly recordedTime: string;
    private sockets = 0;

    constructor(input: ReplayServerInput) {
        this.input = input;
        this.recordedTime = toNotesOf(input.recording, 'answer')
            .find(({ body }) => body.includes('"serverNowEpochMs"'))!.body;
        this.server = createServer((request, response) => void this.answer(request, response));
        new WebSocketServer({ server: this.server }).on('connection', (socket) => {
            this.sockets += 1;
            void new RecordedSocket(socket, {
                ...input,
                number: this.sockets,
                counts: this.socketCounts,
                readServerTime: () => this.readServerTime()
            });
        });
    }

    async listen(): Promise<void> {
        this.server.listen(0, '127.0.0.1');
        await once(this.server, 'listening');
    }

    /** Only a page of this machine's own name gets the browser's keys and locks without a certificate. */
    getOrigin(): string {
        return `http://localhost:${(this.server.address() as AddressInfo).port}`;
    }

    /** The same text with this server in place of the bench's. */
    toServedText(recorded: string): string {
        const origin = this.getOrigin();
        return recorded.replaceAll(SIMULATED_API_ORIGIN, origin)
            .replaceAll(SIMULATED_API_ORIGIN.replace('http', 'ws'), origin.replace('http', 'ws'));
    }

    close(): void {
        this.server.closeAllConnections();
        this.server.close();
    }

    private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
        const path = request.url!;
        const { measuredPage, neighboursPage } = this.input.scripts;
        // Read to its end whatever it asks, so the connection can be used again.
        const body = await text(request);
        if (path.startsWith(HANDSHAKE_PATH)) {
            const step = path.slice(HANDSHAKE_PATH.length) as HandshakeStep;
            return reply(response, 'application/json', await this.shakeHands(step, JSON.parse(body) as HandshakeInput));
        }
        switch (path) {
            case '/':
                return reply(response, 'text/html', '<!doctype html><script src=/measured-page.js></script>');
            case '/neighbours':
                return reply(response, 'text/html', '<!doctype html><script src=/neighbours.js></script>');
            case '/measured-page.js':
                return reply(response, 'text/javascript', measuredPage);
            case '/neighbours.js':
                return reply(response, 'text/javascript', neighboursPage);
            case '/api/time':
                return reply(response, 'application/json', this.readServerTime());
            default:
                return this.replyRecorded(response, this.input.api.answer(request.method!, path));
        }
    }

    /** The page gets no description when a step fails: that link stays closed, and the others go on. */
    private async shakeHands(step: HandshakeStep, input: HandshakeInput): Promise<string> {
        const description = await this.input.shakeHands(step, input).catch((error) => {
            this.failedHandshakes.push(`${step} ${input.link}: ${toError(error).message.slice(0, 500)}`);
        });
        return JSON.stringify(description ?? {});
    }

    private replyRecorded(response: ServerResponse, { atMs, status, headers, body }: ApiAnswer): void {
        this.input.clock.schedule(atMs, () => {
            response.writeHead(status, {
                'content-type': 'application/json',
                ...Object.fromEntries(headers.filter(([name]) => !TRANSFER_HEADERS.includes(name)))
            });
            response.end(this.toServedText(body));
        });
    }

    private readServerTime(): string {
        const { recording, clock } = this.input;
        const nowEpochMs = Math.floor(recording.epochMs + clock.nowMs());
        return this.recordedTime.replace(/"serverNowEpochMs":\d+/, `"serverNowEpochMs":${nowEpochMs}`);
    }
}

function reply(response: ServerResponse, contentType: string, body: string): void {
    response.writeHead(200, { 'content-type': contentType });
    response.end(body);
}
