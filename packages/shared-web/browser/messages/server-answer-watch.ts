import { socketClockRequest } from '@shared/websocket/socket-clock.ts';

export namespace ServerAnswerWatch {
    export type Socket = Pick<WebSocket, 'readyState' | 'send' | 'addEventListener'>;
}

/** How long the server may say nothing before it is asked, and how long it may then take to say anything. */
const SILENCE_MS = 2_000;

interface WatchedSocket {
    readonly socket: ServerAnswerWatch.Socket;
    heardAtMs: number | undefined;
    askedAtMs: number | undefined;
}

/**
 * Whether the server still answers over the page's socket. A dead path shows neither in the socket's state nor in its
 * unsent bytes for many seconds, and a quiet server says nothing for as long, so the page asks it for its clock. Any
 * frame counts as an answer.
 */
export class ServerAnswerWatch {
    #watched: WatchedSocket | undefined;

    /** Asks only when it is called, so a page that has no use for the answer sends nothing. */
    isAnswering(socket: ServerAnswerWatch.Socket | undefined, readNowMs: () => number): boolean {
        if (socket?.readyState !== 1) {
            return false;
        }
        const watched = this.#watched?.socket === socket ? this.#watched : this.#watch(socket, readNowMs);
        const nowMs = readNowMs();
        if (
            watched.askedAtMs === undefined &&
            (watched.heardAtMs === undefined || nowMs - watched.heardAtMs >= SILENCE_MS)
        ) {
            watched.askedAtMs = nowMs;
            socket.send(socketClockRequest(crypto.randomUUID()));
        }
        return watched.askedAtMs === undefined || nowMs - watched.askedAtMs < SILENCE_MS;
    }

    #watch(socket: ServerAnswerWatch.Socket, readNowMs: () => number): WatchedSocket {
        const watched: WatchedSocket = { socket, heardAtMs: undefined, askedAtMs: undefined };
        socket.addEventListener('message', () => {
            watched.heardAtMs = readNowMs();
            watched.askedAtMs = undefined;
        });
        this.#watched = watched;
        return watched;
    }
}
