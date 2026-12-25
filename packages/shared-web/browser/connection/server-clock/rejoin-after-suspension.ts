import { toExponentialBackoffMs } from '@shared/resilience/ComputeAsyncTask.ts';
import { sleepWithAbortReason } from '@shared/resilience/timing/sleep-with-abort-reason.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { computeRateLimitRetryDelayMs } from '../../api/compute-rate-limit-retry-delay-ms.ts';
import { ApiHttpError } from '../../api/http-error.ts';
import { BrowserActivity } from '../../browser-activity.ts';
import type { RallarWsFacade } from '../../rallar-realtime-facade.ts';
import { isLostConnectionEnd } from '../../session/is-lost-connection-end.ts';

/**
 * The wait after a failed attempt doubles from the first of these to the second. A page just shown can be ahead of its
 * network, so it starts short.
 */
const FIRST_WAIT_MS = 500;
const LONGEST_WAIT_MS = 8_000;
/**
 * How long a visible, online page keeps trying. The browser says online also when no server can be reached, so a count of
 * attempts would end within seconds of an outage. It is the longest of the server's default times for a return: 2 minutes
 * to a seat in a full lobby, 10 to an empty temporary room, 15 to one a guest created. A later entry is told so.
 */
const LONGEST_RETURN_MS = 15 * 60_000;
/** The random part of a rate limit's wait doubles with every refusal up to this one. */
const LAST_SPREAD_REFUSAL = 6;
/** Longer than a connect takes on a slow device; a request stalled by a network change would otherwise never end. */
const ATTEMPT_TIMEOUT_MS = 30_000;
/** Answers another attempt cannot change: signed out, refused, or no such room. */
const FINAL_STATUSES: readonly number[] = [401, 403, 404];

export interface RejoinAfterSuspensionInput {
    readonly ws: Pick<RallarWsFacade, 'onLifecycle'>;
    /** The connection is gone, or `resume` was called; the app stops sending until `rejoin` resolves. */
    suspended(): void;
    /**
     * Connects and enters the page's room again, and rejects when it could not. A server's answer counts as the
     * error or as a cause of it: after a rate limit the next attempt waits as long as the server states. The signal
     * aborts once the attempt no longer counts: another tab took the connection, the page was suspended again, 30 s
     * passed, or stop. An attempt that goes on after it must change nothing.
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

/** What a page tried since it was last shown or came online. */
interface RejoinVisit {
    failures: number;
    /** Planned waits and attempts, not the clock, which runs on while a device sleeps. */
    triedMs: number;
}

/** Answers the last failure, or undefined once back; a failure while the page is away starts neither wait nor limit. */
async function attemptRejoins(run: RejoinRun, signal: AbortSignal): Promise<Error | undefined> {
    const visit: RejoinVisit = { failures: 0, triedMs: 0 };
    const stopWatching = run.activity.onChange(() => {
        visit.failures = 0;
        visit.triedMs = 0;
    });
    try {
        return await attemptRejoinsDuring(visit, run, signal);
    }
    finally {
        stopWatching();
    }
}

async function attemptRejoinsDuring(
    visit: RejoinVisit,
    { input, activity, wait }: RejoinRun,
    signal: AbortSignal
): Promise<Error | undefined> {
    let refusals = 0;
    await sleepWithAbortReason(Math.max(0, wait.untilMs - performance.now()), signal, () => signal.reason);
    while (true) {
        await waitUntilActive(activity, signal);
        const startedAtMs = performance.now();
        const failure = await attemptRejoin(input, signal);
        signal.throwIfAborted();
        if (!failure) {
            wait.untilMs = 0;
            return undefined;
        }
        const answer = findHttpError(failure);
        if (answer && FINAL_STATUSES.includes(answer.status)) {
            return failure;
        }
        refusals += answer?.status === 429 ? 1 : 0;
        const nowMs = performance.now();
        const statedWaitMs = answer ? computeStatedWaitMs(answer, refusals) : 0;
        wait.untilMs = nowMs + statedWaitMs;
        const waitMs = Math.max(statedWaitMs, activity.isActive() ? recordFailure(visit, nowMs - startedAtMs) : 0);
        if (visit.triedMs + waitMs >= LONGEST_RETURN_MS) {
            return failure;
        }
        visit.triedMs += waitMs;
        await sleepWithAbortReason(waitMs, signal, () => signal.reason);
    }
}

/** Answers the wait before the next attempt. */
function recordFailure(visit: RejoinVisit, attemptMs: number): number {
    visit.failures += 1;
    visit.triedMs += Math.min(attemptMs, ATTEMPT_TIMEOUT_MS);
    // A server outage cuts every page off at once, and without a random part they would all ask at once again.
    return toExponentialBackoffMs(visit.failures, LONGEST_WAIT_MS, FIRST_WAIT_MS) * (1 - Math.random() / 2);
}

function computeStatedWaitMs(answer: ApiHttpError, refusals: number): number {
    const attempt = Math.min(refusals, LAST_SPREAD_REFUSAL);
    return computeRateLimitRetryDelayMs({ error: answer, attempt, random: Math.random(), nowMs: Date.now() });
}

/** An app's own error can name the server's answer as its cause. */
function findHttpError(failure: Error): ApiHttpError | undefined {
    if (failure instanceof ApiHttpError) {
        return failure;
    }
    return failure.cause instanceof Error ? findHttpError(failure.cause) : undefined;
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
