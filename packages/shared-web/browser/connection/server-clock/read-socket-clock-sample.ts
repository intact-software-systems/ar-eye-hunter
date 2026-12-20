import { decodeServerTimeResponse, type ServerTimeResponse } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { SOCKET_CLOCK_REPLY_PREFIX, socketClockRequest } from '@shared/websocket/socket-clock.ts';
import type { ServerClockReadFailure, ServerClockSample } from './read-server-clock-sample.ts';

export interface ReadSocketClockSampleInput {
    readonly readSocket: () => Pick<WebSocket, 'readyState' | 'send' | 'addEventListener'> | undefined;
    readonly expectedServerPeerId: string;
    readonly nowMonotonicMs: () => number;
    readonly signal: AbortSignal;
}

/** Only the matching reply on the socket that sent the challenge can bound this round trip. */
export async function readSocketClockSample(
    input: ReadSocketClockSampleInput
): Promise<Either<ServerClockReadFailure, ServerClockSample>> {
    const listeners = new AbortController();
    try {
        input.signal.throwIfAborted();
        const socket = input.readSocket();
        if (socket?.readyState !== 1) {
            throw new Error('Clock sample requires an open socket.');
        }
        const nonce = crypto.randomUUID();
        const prefix = SOCKET_CLOCK_REPLY_PREFIX + nonce + ' ';
        const reply = Promise.withResolvers<ServerTimeResponse>();
        const options = { signal: listeners.signal };
        socket.addEventListener('message', (event) => {
            if (typeof event.data !== 'string' || !event.data.startsWith(prefix)) {
                return;
            }
            try {
                const value: ApiJsonValue = JSON.parse(event.data.slice(prefix.length));
                const reading = decodeServerTimeResponse(value, input.expectedServerPeerId);
                if (reading === undefined || input.readSocket() !== socket) {
                    throw new Error('Socket clock response has an invalid time, build, peer or connection.');
                }
                reply.resolve(reading);
            }
            catch (error) {
                reply.reject(error);
            }
        }, options);
        socket.addEventListener('close', () => reply.reject(new Error('Clock socket closed.')), options);
        input.signal.addEventListener('abort', () => reply.reject(input.signal.reason), options);
        const requestStartedAtMonotonicMs = input.nowMonotonicMs();
        socket.send(socketClockRequest(nonce));
        const reading = await reply.promise;
        input.signal.throwIfAborted();
        if (input.readSocket() !== socket || socket.readyState !== 1) {
            throw new Error('Clock socket changed during the observation.');
        }
        return Either.ofRight({
            remoteEpochMs: reading.serverNowEpochMs,
            serverBuild: reading.build,
            requestStartedAtMonotonicMs,
            responseReceivedAtMonotonicMs: input.nowMonotonicMs()
        });
    }
    catch (error) {
        return Either.ofLeft({ code: input.signal.aborted ? 'aborted' : 'network', cause: toError(error) });
    }
    finally {
        listeners.abort();
    }
}
