import { sleepWithAbortReason } from '@shared/resilience/timing/sleep-with-abort-reason.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { ApiHttpError } from '../api/http-error.ts';
import { BrowserActivity } from '../browser-activity.ts';
import type { RallarWsFacade } from '../rallar-realtime-facade.ts';
import type { RallarUnsubscribe } from '../rallar-shared-contracts.ts';
import { SERVER_CLOCK_ENDED_REASON_PREFIX } from '../session/rallar-lifecycle-coordinator.ts';

/** The waits before each attempt, 15.5 s in all; a page just shown can be ahead of its network. */
const ATTEMPT_DELAYS_MS = [0, 500, 1_000, 2_000, 4_000, 8_000] as const;
/** Answers another attempt cannot change: signed out, refused, or no such room. */
const FINAL_STATUSES: readonly number[] = [401, 403, 404];

export interface RejoinAfterSuspensionInput {
    readonly ws: Pick<RallarWsFacade, 'onLifecycle'>;
    /** The connection is gone; the app stops sending until `rejoin` resolves. */
    suspended(): void;
    /**
     * Connects and enters the page's room again, and rejects when it could not. The signal aborts once the attempt no
     * longer counts: another tab took the connection, the session disconnected, the page was suspended again, or stop.
     */
    rejoin(signal: AbortSignal): Promise<void>;
    /** The page stays disconnected until its player asks for the connection. */
    failed(error: Error): void;
}

/**
 * The way back of a page the platform disconnected because it was hidden, frozen or offline for too long. It never acts
 * on `connection-replaced`, or two visible tabs would take the connection from each other in turns.
 */
export function startRejoinAfterSuspension(input: RejoinAfterSuspensionInput): RallarUnsubscribe {
    const activity = new BrowserActivity();
    let current = new AbortController();
    const unsubscribe = input.ws.onLifecycle((event) => {
        if (event.kind !== 'disconnected') {
            return;
        }
        current.abort();
        if (event.reason?.startsWith(SERVER_CLOCK_ENDED_REASON_PREFIX)) {
            current = new AbortController();
            input.suspended();
            void rejoinWhileActive(input, activity, current.signal);
        }
    }, { emitCurrent: false });
    return () => {
        unsubscribe();
        current.abort();
    };
}

async function rejoinWhileActive(
    input: RejoinAfterSuspensionInput,
    activity: BrowserActivity,
    signal: AbortSignal
): Promise<void> {
    try {
        const failure = await attemptRejoins(input, activity, signal);
        if (failure && !signal.aborted) {
            input.failed(failure);
        }
    }
    catch (error) {
        if (!signal.aborted) {
            throw error;
        }
    }
}

/** Answers the last failure, or undefined once back; an attempt the page left meanwhile is not counted. */
async function attemptRejoins(
    input: RejoinAfterSuspensionInput,
    activity: BrowserActivity,
    signal: AbortSignal
): Promise<Error | undefined> {
    let failure: Error | undefined;
    for (const delayMs of ATTEMPT_DELAYS_MS) {
        await sleepWithAbortReason(delayMs, signal, () => signal.reason);
        do {
            await waitUntilActive(activity, signal);
            failure = await input.rejoin(signal).then(() => undefined, toError);
            signal.throwIfAborted();
        }
        while (failure && !activity.isActive());
        if (!failure || (failure instanceof ApiHttpError && FINAL_STATUSES.includes(failure.status))) {
            return failure;
        }
    }
    return failure;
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
