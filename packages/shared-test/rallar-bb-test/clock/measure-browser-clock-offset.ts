import { decodeApiConfigResponse } from '@shared-web/browser/connection/decode-api-config-response.ts';
import { readServerClockSample } from '@shared-web/browser/connection/server-clock/read-server-clock-sample.ts';
import { Either, EitherCollectors } from '@shared/resilience/Either.ts';
import { DeadlineAbortScope } from '@shared/resilience/timing/deadline-abort-scope.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { createBrowserCommandAbortScope, decodeAbortReason } from '../browser/browser-command-cancellation.ts';
import type { CommandWithId } from '../browser/browser-command-contracts.ts';
import { requireBrowserCommandFetch, type BrowserCommandEnvironment } from '../browser/browser-command-environment.ts';
import { resolveConfigApiBaseUrl } from '../browser/browser-command-placeholders.ts';
import type {
    RallarBlackBoxTestCommandContext,
    RallarBlackBoxTestCommandOutcome
} from '../rallar-black-box-test-contracts.ts';

import {
    computeRallarBlackBoxClockReading,
    resolveNarrowestRallarBlackBoxClockReading,
    type RallarBlackBoxClockOffset,
    type RallarBlackBoxClockReading
} from './compute-rallar-black-box-clock-offset.ts';

export interface BrowserClockEnvironment extends BrowserCommandEnvironment {
    readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
    /** The page's monotonic clock, in milliseconds from any fixed start. */
    readonly nowMonotonicMs: () => number;
}

type ClockOffsetCommand = Extract<CommandWithId, { kind: 'clock.offset'; }>;

interface ApiClock {
    readonly apiBaseUrl: string;
    readonly serverPeerId: string;
}

/** Enough for one request of a warm connection to miss the others' queueing; spaced so that they do not share it. */
const ATTEMPT_COUNT = 8;
const ATTEMPT_INTERVAL_MS = 100;
/** An answer this late is past any round trip a reading takes. */
const ATTEMPT_TIMEOUT_MS = 1_000;

export async function measureBrowserClockOffset(
    command: ClockOffsetCommand,
    context: RallarBlackBoxTestCommandContext,
    environment: BrowserClockEnvironment
): Promise<RallarBlackBoxTestCommandOutcome> {
    const abort = createBrowserCommandAbortScope(command, context, environment.now);
    try {
        const attempts = await readClockAttempts(resolveConfigApiBaseUrl(context.config()), environment, abort.signal);
        const reading = resolveNarrowestRallarBlackBoxClockReading(EitherCollectors.toListFoldRights(attempts));
        if (reading === undefined) {
            const refusals = [...new Set(EitherCollectors.toListFoldLefts(attempts))];
            return {
                status: 'failed',
                error: {
                    code: 'RALLAR_BLACK_BOX_CLOCK_OFFSET_NOT_MEASURED',
                    message: `None of ${ATTEMPT_COUNT} attempts at GET /api/time gave a reading: ${refusals.join(' ')}`
                },
                nextStatus: 'failed'
            };
        }
        const offset: RallarBlackBoxClockOffset = { reference: 'api-time', ...reading };
        return { status: 'ok', value: offset, nextStatus: context.state().status };
    }
    finally {
        abort.cleanup();
    }
}

/**
 * An attempt reads the API's config until one names the API's clock, and then that clock. The config read therefore has
 * the attempts' own retry and time limit, and leaves the connection open for the samples behind it.
 */
async function readClockAttempts(
    apiBaseUrl: string | undefined,
    environment: BrowserClockEnvironment,
    signal: AbortSignal | undefined
): Promise<readonly Either<string, RallarBlackBoxClockReading>[]> {
    const attempts: Either<string, RallarBlackBoxClockReading>[] = [];
    let clock: ApiClock | undefined;
    while (attempts.length < ATTEMPT_COUNT) {
        if (attempts.length > 0) {
            await environment.sleep(ATTEMPT_INTERVAL_MS, signal);
        }
        const deadline = createAttemptDeadline(signal);
        try {
            const named = clock === undefined
                ? await readApiClock(apiBaseUrl, environment, deadline.signal)
                : Either.ofRight<string, ApiClock>(clock);
            clock = named.right;
            attempts.push(
                await named.fold(
                    (refusal) => Promise.resolve(Either.ofLeft(refusal)),
                    (known) => readClockSample(known, environment, deadline.signal)
                )
            );
        }
        finally {
            deadline.cleanup();
        }
        if (signal?.aborted) {
            throw decodeAbortReason(signal.reason);
        }
    }
    return attempts;
}

function createAttemptDeadline(signal: AbortSignal | undefined): DeadlineAbortScope<Error> {
    return new DeadlineAbortScope({
        parentSignal: signal,
        timeoutMs: ATTEMPT_TIMEOUT_MS,
        toParentReason: (parent) => decodeAbortReason(parent.reason),
        toTimeoutReason: () => new Error(`The API gave no answer within ${ATTEMPT_TIMEOUT_MS} ms.`)
    });
}

async function readApiClock(
    apiBaseUrl: string | undefined,
    environment: BrowserClockEnvironment,
    signal: AbortSignal
): Promise<Either<string, ApiClock>> {
    const apiUrl = URL.parse(`${apiBaseUrl}/api/config`);
    if (apiBaseUrl === undefined || apiUrl === null) {
        return Either.ofLeft('The agent\'s config names no apiBaseUrl to read /api/config at.');
    }
    const fetch = requireBrowserCommandFetch(environment, 'clock.offset');
    try {
        const response = await fetch(apiUrl.toString(), { signal });
        if (!response.ok) {
            return Either.ofLeft(`GET /api/config returned HTTP ${response.status}.`);
        }
        return decodeApiConfigResponse(await response.json(), apiUrl).mapRight((config) => ({
            apiBaseUrl,
            serverPeerId: config.clockPeerId ?? config.serverPeerId
        }));
    }
    catch (error) {
        return Either.ofLeft(`GET /api/config: ${toError(error).message}`);
    }
}

/**
 * The page's clock is read between the answer and the end of the round trip, so the reading lies inside it whatever the
 * page did in between.
 */
async function readClockSample(
    clock: ApiClock,
    environment: BrowserClockEnvironment,
    signal: AbortSignal
): Promise<Either<string, RallarBlackBoxClockReading>> {
    const sample = await readServerClockSample(
        { baseUrl: clock.apiBaseUrl, expectedServerPeerId: clock.serverPeerId, signal },
        {
            fetch: requireBrowserCommandFetch(environment, 'clock.offset'),
            nowMonotonicMs: environment.nowMonotonicMs
        }
    );
    const agentEpochMs = environment.now();
    const endedAtMonotonicMs = environment.nowMonotonicMs();
    return sample
        .mapLeft(({ cause }) => cause.message)
        .flatMap(
            (refusal) => Either.ofLeft(refusal),
            (answer) =>
                computeRallarBlackBoxClockReading(
                    { ...answer, responseReceivedAtMonotonicMs: endedAtMonotonicMs },
                    agentEpochMs
                ).mapLeft((issues) => issues.join(' '))
        );
}
