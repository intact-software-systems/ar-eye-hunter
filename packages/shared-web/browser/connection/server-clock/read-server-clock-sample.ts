import { readServerClockEpoch } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { RemoteClockObservation } from '@shared/resilience/remote-clock.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { isRetryableApiViewStatus } from '../../api/read-api-view.ts';

export interface ReadServerClockSampleInput {
    readonly baseUrl: string;
    readonly expectedServerPeerId: string;
    readonly signal: AbortSignal | undefined;
}

export interface ServerClockSampleDependencies {
    readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
    readonly nowMonotonicMs: () => number;
}

export interface ServerClockReadFailure {
    readonly code: 'http' | 'invalid-response' | 'aborted' | 'network';
    readonly cause: Error;
}

/** Fresh acquisition may recover without relaxing the clock policy. */
export class TransientClockError extends Error {}

export async function readServerClockSample(
    input: ReadServerClockSampleInput,
    dependencies: ServerClockSampleDependencies
): Promise<Either<ServerClockReadFailure, RemoteClockObservation>> {
    const requestStartedAtMonotonicMs = dependencies.nowMonotonicMs();
    try {
        input.signal?.throwIfAborted();
        const response = await dependencies.fetch(`${input.baseUrl}/api/time`, {
            method: 'GET',
            headers: { accept: 'application/json' },
            cache: 'no-store',
            signal: input.signal
        });
        if (!response.ok) {
            // An anonymous clock request carries no account authority.
            const Failure = isRetryableApiViewStatus(response.status) ? TransientClockError : Error;
            return Either.ofLeft({
                code: 'http',
                cause: new Failure(`Server clock request returned HTTP ${response.status}.`)
            });
        }
        const value: ApiJsonValue = await response.json();
        input.signal?.throwIfAborted();
        const remoteEpochMs = readServerClockEpoch(value, input.expectedServerPeerId);
        if (remoteEpochMs === undefined) {
            return Either.ofLeft({
                code: 'invalid-response',
                cause: new Error('Server clock response has an invalid time or server identity.')
            });
        }
        return Either.ofRight({
            remoteEpochMs,
            requestStartedAtMonotonicMs,
            responseReceivedAtMonotonicMs: dependencies.nowMonotonicMs()
        });
    }
    catch (error) {
        const code = input.signal?.aborted ? 'aborted' : error instanceof SyntaxError ? 'invalid-response' : 'network';
        const cause = toError(error);
        return Either.ofLeft({
            code,
            cause: code === 'network' ? new TransientClockError(cause.message, { cause }) : cause
        });
    }
}
