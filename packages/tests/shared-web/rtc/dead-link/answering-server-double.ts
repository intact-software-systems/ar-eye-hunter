import { vi } from 'vitest';

import { replyToSocketClockRequest } from '@shared/websocket/socket-clock.ts';

import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';

/** The server's end of a page's connections: it answers what the page asks for the time, unless the network is gone. */
export class AnsweringServerDouble {
    #answers = true;
    #unanswered: (() => void)[] = [];

    /** Every socket that the page opens from now on is this server's. */
    install(): void {
        vi.stubGlobal('WebSocket', this.#createSocketClass());
    }

    /** A connection that is open already. */
    openSocket(): TestWebSocket {
        const Socket = this.#createSocketClass();
        const socket = new Socket('ws://answering-server');
        socket.open();
        return socket;
    }

    stopAnswering(): void {
        this.#answers = false;
    }

    /** What the page sent meanwhile arrives now. */
    async answerAgain(): Promise<void> {
        this.#answers = true;
        for (const answer of this.#unanswered.splice(0)) {
            answer();
        }
        await vi.advanceTimersByTimeAsync(0);
    }

    #createSocketClass(): typeof TestWebSocket {
        const answer = (socket: TestWebSocket, data: string): void => this.#answer(socket, data);
        return class extends TestWebSocket {
            override send(data: string): number {
                const sent = super.send(data);
                answer(this, data);
                return sent;
            }
        };
    }

    #answer(socket: TestWebSocket, data: string): void {
        const reply = replyToSocketClockRequest(data, { serverPeerId: 'server', build: null }, Date.now);
        if (reply === undefined) {
            return;
        }
        const answer = (): void => socket.receive(reply);
        if (this.#answers) {
            queueMicrotask(answer);
        }
        else {
            this.#unanswered.push(answer);
        }
    }
}
