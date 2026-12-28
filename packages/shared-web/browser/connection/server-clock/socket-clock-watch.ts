import { Either } from '@shared/resilience/Either.ts';
import type { RemoteClockWindow } from '@shared/resilience/remote-clock.ts';

import type { BrowserServerClockSession } from './browser-server-clock-session.ts';
import type { BrowserServerClock } from './browser-server-clock.ts';
import type { ReadSocketClockSampleInput } from './read-socket-clock-sample.ts';

export namespace SocketClockWatch {
    export type Socket = NonNullable<ReturnType<ReadSocketClockSampleInput['readSocket']>>;

    export interface Input {
        readonly readSocket: ReadSocketClockSampleInput['readSocket'];
        /** Ends the open socket at once, its network path being dead; its client then reconnects. */
        readonly dropSilentSocket: () => void;
        /** Whether this session is the appointed director of a room, which other players wait on. */
        readonly directsRoom: () => boolean;
        readonly nowMonotonicMs: () => number;
    }
}

interface WatchedSocket {
    readonly socket: SocketClockWatch.Socket;
    unansweredRequests: number;
    heardSinceRequest: boolean;
    /** When the first request since its last good answer failed; none has failed while undefined. */
    firstFailureAtMs: number | undefined;
}

/**
 * With the renewal's 2 s timeout and its waits of 0.5, 1 and 2 s, the fourth request times out 11.5 s after the first
 * was sent. Three would be 7.5 s, and a busy page can take 8 s to get an answer.
 */
const MAX_UNANSWERED_REQUESTS = 4;

/**
 * How long clock requests over an open socket may go on failing, from the first failure after a good answer, before
 * the connection of a page that directs a room ends, so that another player can direct it. The clock itself would hold
 * its last good reading for minutes, while the page's short-lived messages are already lost. Any other page keeps a
 * connection that still brings its messages, however late. Not counted from the good answer: a page that stood still asked nothing meanwhile, and
 * its first request afterwards can fail on a healthy connection. It is 1.5 times the longest run of failures seen in
 * ordinary play on a slow machine, which was 32 s (D1199).
 */
export const MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST = 50_000;

/**
 * Judges an open socket by the clock requests sent over it, which nothing else does. A socket that only meets silence
 * is dead and is dropped, so that its client reconnects; any frame answers for it there, a late answer or one of
 * another kind included. A socket that lives but gives no good answer for too long ends the connection of a room's
 * director, which the clock's session does. Each socket is judged by its own requests, so the time without one never counts.
 */
export class SocketClockWatch {
    readonly #input: SocketClockWatch.Input;
    #watched: WatchedSocket | undefined;

    constructor(input: SocketClockWatch.Input) {
        this.#input = input;
    }

    /** Runs one clock request over the socket; a failure states when it also ends the connection. */
    async observe(
        socket: SocketClockWatch.Socket,
        requestClock: () => Promise<Either<BrowserServerClock.Failure, RemoteClockWindow>>
    ): Promise<Either<BrowserServerClockSession.FailedRenewal, RemoteClockWindow>> {
        const watched = this.#watched?.socket === socket ? this.#watched : this.#watch(socket);
        watched.heardSinceRequest = false;
        const answered = await requestClock();
        if (answered.left === undefined) {
            watched.firstFailureAtMs = undefined;
            return answered;
        }
        if (answered.left.code === 'timeout' && !watched.heardSinceRequest) {
            watched.unansweredRequests += 1;
            if (watched.unansweredRequests >= MAX_UNANSWERED_REQUESTS && this.#isCurrent(watched)) {
                this.#input.dropSilentSocket();
            }
        }
        const nowMs = this.#input.nowMonotonicMs();
        watched.firstFailureAtMs ??= nowMs;
        if (
            nowMs - watched.firstFailureAtMs < MAX_MS_SINCE_FIRST_FAILED_CLOCK_REQUEST || !this.#isCurrent(watched) ||
            !this.#input.directsRoom()
        ) {
            return answered;
        }
        return Either.ofLeft({
            ...answered.left,
            endsLifetime: new Error('No good clock answer over the open socket in time.')
        });
    }

    #isCurrent({ socket }: WatchedSocket): boolean {
        return this.#input.readSocket() === socket;
    }

    #watch(socket: SocketClockWatch.Socket): WatchedSocket {
        const watched: WatchedSocket = {
            socket,
            unansweredRequests: 0,
            heardSinceRequest: false,
            firstFailureAtMs: undefined
        };
        socket.addEventListener('message', () => {
            watched.unansweredRequests = 0;
            watched.heardSinceRequest = true;
        });
        this.#watched = watched;
        return watched;
    }
}
