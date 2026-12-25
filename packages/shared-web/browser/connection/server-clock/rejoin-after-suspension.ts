import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import { sleepWithAbortReason } from '@shared/resilience/timing/sleep-with-abort-reason.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { computeRateLimitRetryDelayMs } from '../../api/compute-rate-limit-retry-delay-ms.ts';
import { ApiHttpError } from '../../api/http-error.ts';
import { BrowserActivity } from '../../browser-activity.ts';
import type { RallarWsFacade } from '../../rallar-realtime-facade.ts';
import { isLostConnectionEnd } from '../../session/is-lost-connection-end.ts';

/** The longest waits after failed attempts, at random down to half of it, and longer where a rate limit states it; a page just shown can be ahead of its network. */
const RETRY_BACKOFF: FailureBackoff.Config = { baseMs: 500, maxMs: 8_000 };
/**
 * How long a visible, online page keeps trying. The browser says online also when no server can be reached, so a count of
 * attempts would end within seconds of an outage. The server keeps an empty temporary room for 15 minutes by default and
 * a seat in a full lobby for 2, and an entry after that is told so.
 */
const LONGEST_RETURN_MS = 15 * 60_000;
/** The random part of a rate limit's wait doubles with every failure up to this one. */
const LAST_SPREAD_FAILURE = 6;
/** Longer than a connect takes on a slow device; a request stalled by a network change would otherwise never end. */
const ATTEMPT_TIMEOUT_MS = 30_000;
/** Answers another attempt cannot change: signed out, refused, or no such room. */
const FINAL_STATUSES: readonly number[] = [401, 403, 404];

export interface RejoinAfterSuspensionInput {
    readonly ws: Pick<RallarWsFacade, 'onLifecycle'>;
    /** The connection is gone, or `resume` was called; the app stops sending until `rejoin` resolves. */
    suspended(): void;
    /**
     * Connects and enters the page's room again, and rejects when it could not. After a rate limit, as the error or a
     * cause of it, the next attempt waits as long as the server states. The signal aborts once the attempt no
     * longer counts: another tab took the connection, the page was suspended again, 30 s passed, or stop. An attempt that
     * goes on after it must change nothing.
     */
    rejoin(signal: AbortSignal): Promise<void>;
    /** Nothing more is attempted; the app offers its player a way to ask for the connection. */
    failed(error: Error): void;
}

export interface RejoinAfterSuspension {
    /**
     * Starts the way back without its event: a connect failed because the page was hidden, or its player asks for it. It
     * tries at once, also while a rate limit still asks to wait.
     */
    resume(): void;
    stop(): void;
}

interface RejoinWait {
    /** On the `performance.now()` clock; kept across suspensions, or switching tabs again would skip a stated wait. */
    untilMs: number;
}

/**
 * The way back of a page the platform disconnected because it was hidden, frozen or offline for too long, because its
 * open socket gave no good clock answer for too long, or because it gave up reconnecting its socket. It never acts on
 * `connection-replaced`, or two visible tabs would take the connection from each other in turns.
 */
export function startRejoinAfterSuspension(input: RejoinAfterSuspensionInput): RejoinAfterSuspension {
    const activity = new BrowserActivity();
    let current = new AbortController();
    const wait: RejoinWait = { untilMs: 0 };
    const restart = (): void => {
        current.abort();
        current = new AbortController();
        input.suspended();
        void rejoinWhileActive({ input, activity, wait }, current.signal);
    };
    const unsubscribe = input.ws.onLifecycle((event) => {
        if (event.kind !== 'disconnected') {
            return;
        }
        if (isLostConnectionEnd(event)) {
            restart();
        }
        else {
            current.abort();
        }
    }, { emitCurrent: false });
    return {
        resume: () => {
            wait.untilMs = 0;
            restart();
        },
        stop: () => {
            unsubscribe();
            current.abort();
        }
    };
}

interface RejoinRun {
    readonly input: RejoinAfterSuspensionInput;
    readonly activity: BrowserActivity;
    readonly wait: RejoinWait;
}

async function rejoinWhileActive(run: RejoinRun, signal: AbortSignal): Promise<void> {
    try {
        const failure = await attemptRejoins(run, signal);
        if (failure && !signal.aborted) {
            run.input.failed(failure);
        }
    }
    catch (error) {
        if (!signal.aborted) {
            throw error;
        }
    }
}

/** Answers the last failure, or undefined once back; a failure while the page is away starts neither wait nor limit. */
async function attemptRejoins({ input, activity, wait }: RejoinRun, signal: AbortSignal): Promise<Error | undefined> {
    const backoff = new FailureBackoff(RETRY_BACKOFF);
    let retryAtMs = 0;
    let givesUpAtMs: number | undefined;
    while (true) {
        const waitMs = Math.max(0, retryAtMs - performance.now(), wait.untilMs - performance.now());
        await sleepWithAbortReason(waitMs, signal, () => signal.reason);
        if (!activity.isActive()) {
            givesUpAtMs = undefined;
            await waitUntilActive(activity, signal);
        }
        givesUpAtMs ??= performance.now() + LONGEST_RETURN_MS;
        const failure = await attemptRejoin(input, signal);
        signal.throwIfAborted();
        const nowMs = performance.now();
        const failures = Math.min(backoff.getConsecutiveFailures() + 1, LAST_SPREAD_FAILURE);
        wait.untilMs = failure ? nowMs + computeStatedWaitMs(failure, failures) : 0;
        if (!failure || (failure instanceof ApiHttpError && FINAL_STATUSES.includes(failure.status))) {
            return failure;
        }
        if (activity.isActive()) {
            if (nowMs >= givesUpAtMs) {
                return failure;
            }
            const longestWaitMs = backoff.recordFailure(nowMs) - nowMs;
            // A server outage cuts every page off at once, and without a random part they would all ask at once again.
            retryAtMs = nowMs + longestWaitMs * (1 - Math.random() / 2);
        }
    }
}

/** An app's own error can name the refusal as its cause. */
function computeStatedWaitMs(failure: Error, attempt: number): number {
    let error = failure;
    while (!(error instanceof ApiHttpError) && error.cause instanceof Error) {
        error = error.cause;
    }
    return computeRateLimitRetryDelayMs({ error, attempt, random: Math.random(), nowMs: Date.now() });
}

async function attemptRejoin(input: RejoinAfterSuspensionInput, signal: AbortSignal): Promise<Error | undefined> {
    const attempt = new AbortController();
    const ended = Promise.withResolvers<never>();
    const end = (reason: Error): void => {
        attempt.abort(reason);
        ended.reject(reason);
    };
    const abort = (): void => end(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(
        () => end(new Error(`The page did not rejoin within ${ATTEMPT_TIMEOUT_MS / 1_000} seconds.`)),
        ATTEMPT_TIMEOUT_MS
    );
    try {
        await Promise.race([input.rejoin(attempt.signal), ended.promise]);
        return undefined;
    }
    catch (error) {
        return toError(error);
    }
    finally {
        clearTimeout(timeout);
        signal.removeEventListener('abort', abort);
    }
}

async function waitUntilActive(activity: BrowserActivity, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (activity.isActive()) {
        return;
    }
    const active = Promise.withResolvers<void>();
    const stop = activity.onChange(() => {
        if (activity.isActive()) {
            active.resolve();
        }
    });
    const abort = (): void => active.reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    try {
        await active.promise;
    }
    finally {
        stop();
        signal.removeEventListener('abort', abort);
    }
}
