import type { Either } from '@shared/resilience/Either.ts';
import type { RemoteClockWindow } from '@shared/resilience/remote-clock.ts';

import type { BrowserServerClock } from './browser-server-clock.ts';
import type { ReadSocketClockSampleInput } from './read-socket-clock-sample.ts';

export namespace SilentSocketWatch {
    export type Socket = NonNullable<ReturnType<ReadSocketClockSampleInput['readSocket']>>;

    export interface Input {
        readonly readSocket: ReadSocketClockSampleInput['readSocket'];
        /** Ends the open socket at once, its network path being dead; its client then reconnects. */
        readonly dropSilentSocket: () => void;
    }
}

interface WatchedSocket {
    readonly socket: SilentSocketWatch.Socket;
    unansweredRequests: number;
    heardSinceRequest: boolean;
}

/**
 * With the renewal's 2 s timeout and its waits of 0.5, 1 and 2 s, the fourth request times out 11.5 s after the first
 * was sent. Three would be 7.5 s, and a busy page can take 8 s to get an answer.
 */
const MAX_UNANSWERED_REQUESTS = 4;

/**
 * Notices a socket that is open but dead: a network path can go without a close, and nothing else tells the page. The
 * clock requests ask, and any frame answers for the socket, a late answer or one of another kind included.
 */
export class SilentSocketWatch {
    readonly #input: SilentSocketWatch.Input;
    #watched: WatchedSocket | undefined;

    constructor(input: SilentSocketWatch.Input) {
        this.#input = input;
    }

    /** Runs one clock request over the socket, and drops the socket once too many in a row met silence. */
    async observe(
        socket: SilentSocketWatch.Socket,
        requestClock: () => Promise<Either<BrowserServerClock.Failure, RemoteClockWindow>>
    ): Promise<Either<BrowserServerClock.Failure, RemoteClockWindow>> {
        const watched = this.#watched?.socket === socket ? this.#watched : this.#watch(socket);
        watched.heardSinceRequest = false;
        const answered = await requestClock();
        if (answered.left?.code === 'timeout' && !watched.heardSinceRequest) {
            watched.unansweredRequests += 1;
            if (watched.unansweredRequests >= MAX_UNANSWERED_REQUESTS && this.#input.readSocket() === socket) {
                this.#input.dropSilentSocket();
            }
        }
        return answered;
    }

    #watch(socket: SilentSocketWatch.Socket): WatchedSocket {
        const watched: WatchedSocket = { socket, unansweredRequests: 0, heardSinceRequest: false };
        socket.addEventListener('message', () => {
            watched.unansweredRequests = 0;
            watched.heardSinceRequest = true;
        });
        this.#watched = watched;
        return watched;
    }
}
