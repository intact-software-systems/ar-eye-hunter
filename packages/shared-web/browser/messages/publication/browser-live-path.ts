import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { SOCKET_CLOCK_REPLY_PREFIX, socketClockRequest } from '@shared/websocket/socket-clock.ts';

/** How long the server may take to answer before what went before the question counts as still under way. */
const FULL_SOCKET_WAIT_MS = 250;

interface OpenQuestion {
    readonly socket: WebSocket;
    readonly askedAtMs: number;
    readonly answered: AbortController;
}

export namespace BrowserLivePath {
    export interface Input {
        /** The unsent bytes of each open peer link. */
        readonly readUnsentBytesOfLinks: () => readonly number[];
        readonly readSocket: () => WebSocket | undefined;
        readonly nowMs: () => number;
    }
}

/**
 * Whether the way a live value would leave the page is still busy with what went before it. Peer links share one
 * upload, so a free one means that the upload has room and a full one has a slow receiver. The operating system takes
 * a socket's bytes long before they leave, so over the server only an answer tells: it comes after everything sent
 * before the question.
 */
export class BrowserLivePath {
    readonly #input: BrowserLivePath.Input;
    #question: OpenQuestion | undefined;

    constructor(input: BrowserLivePath.Input) {
        this.#input = input;
    }

    isFull(carrier: ALDeliveryCarrier): boolean {
        if (carrier === 'ws') {
            return this.#isSocketFull();
        }
        const links = this.#input.readUnsentBytesOfLinks();
        return links.length > 0 && links.every((unsentBytes) => unsentBytes > 0);
    }

    /** Asks only when it is called and no question is open, so a page without a slower cadence sends nothing. */
    #isSocketFull(): boolean {
        const socket = this.#input.readSocket();
        if (socket?.readyState !== 1) {
            return false;
        }
        if (this.#question?.socket !== socket) {
            this.#ask(socket);
            return false;
        }
        return this.#input.nowMs() - this.#question.askedAtMs >= FULL_SOCKET_WAIT_MS;
    }

    #ask(socket: WebSocket): void {
        this.#question?.answered.abort();
        const nonce = crypto.randomUUID();
        const answered = new AbortController();
        const question = { socket, askedAtMs: this.#input.nowMs(), answered };
        this.#question = question;
        socket.addEventListener('message', ({ data }) => {
            if (typeof data === 'string' && data.startsWith(`${SOCKET_CLOCK_REPLY_PREFIX}${nonce} `)) {
                answered.abort();
                this.#question = undefined;
            }
        }, { signal: answered.signal });
        socket.send(socketClockRequest(nonce));
    }
}
