import { decodeServerTimeResponse, type PlatformBuild } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { RemoteClockObservation } from '@shared/resilience/remote-clock.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { ApiHttpError } from '../../api/http-error.ts';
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

/** One answered clock request: its round trip, and the build the server stated with the time. */
export interface ServerClockSample extends RemoteClockObservation {
    readonly serverBuild: PlatformBuild | null;
}

/** Fresh acquisition may recover without relaxing the clock policy. */
export class TransientClockError extends Error {}

export async function readServerClockSample(
    input: ReadServerClockSampleInput,
    dependencies: ServerClockSampleDependencies
): Promise<Either<ServerClockReadFailure, ServerClockSample>> {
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
            const message = `Server clock request returned HTTP ${response.status}.`;
            // An anonymous clock request carries no account authority, so a refusal of it names no answer as its cause.
            return Either.ofLeft({
                code: 'http',
                cause: isRetryableApiViewStatus(response.status)
                    ? new TransientClockError(message, {
                        cause: new ApiHttpError('GET', '/api/time', response.status, '', response.headers)
                    })
                    : new Error(message)
            });
        }
        const value: ApiJsonValue = await response.json();
        input.signal?.throwIfAborted();
        const reading = decodeServerTimeResponse(value, input.expectedServerPeerId);
        if (reading === undefined) {
            return Either.ofLeft({
                code: 'invalid-response',
                cause: new Error('Server clock response has an invalid time, build or server identity.')
            });
        }
        return Either.ofRight({
            remoteEpochMs: reading.serverNowEpochMs,
            serverBuild: reading.build,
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
