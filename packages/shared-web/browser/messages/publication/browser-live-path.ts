import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { WayQuestion } from '@shared/alm/outbound/publication/way-question.ts';
import { SOCKET_CLOCK_REPLY_PREFIX, socketClockRequest } from '@shared/websocket/socket-clock.ts';

export namespace BrowserLivePath {
    export interface Input {
        readonly isEveryLinkBusy: () => boolean;
        readonly readSocket: () => WebSocket | undefined;
        readonly nowMs: () => number;
    }
}

interface AskedSocket {
    readonly socket: WebSocket;
    readonly question: WayQuestion;
    nonce: string;
}

/** Whether the way a live value would leave the page is still busy with what went before it. */
export class BrowserLivePath {
    readonly #input: BrowserLivePath.Input;
    #asked: AskedSocket | undefined;

    constructor(input: BrowserLivePath.Input) {
        this.#input = input;
    }

    isFull(carrier: ALDeliveryCarrier): boolean {
        return carrier === 'ws' ? this.#isSocketBusy() : this.#input.isEveryLinkBusy();
    }

    /** Asks only when it is called and no question is open, so a page without a slower cadence sends nothing. */
    #isSocketBusy(): boolean {
        const socket = this.#input.readSocket();
        if (socket?.readyState !== 1) {
            return false;
        }
        const asked = this.#asked?.socket === socket ? this.#asked : this.#watch(socket);
        if (!asked.question.isOpen()) {
            asked.nonce = crypto.randomUUID();
            asked.question.recordAsked(this.#input.nowMs());
            socket.send(socketClockRequest(asked.nonce));
        }
        return asked.question.isAnswerLate(this.#input.nowMs());
    }

    #watch(socket: WebSocket): AskedSocket {
        const asked: AskedSocket = { socket, question: new WayQuestion(), nonce: '' };
        socket.addEventListener('message', ({ data }) => {
            if (typeof data === 'string' && data.startsWith(`${SOCKET_CLOCK_REPLY_PREFIX}${asked.nonce} `)) {
                asked.question.recordAnswered(this.#input.nowMs());
            }
        });
        this.#asked = asked;
        return asked;
    }
}
