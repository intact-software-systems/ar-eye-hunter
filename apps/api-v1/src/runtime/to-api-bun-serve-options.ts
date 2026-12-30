import { computeHttpIdleTimeoutSeconds } from '@shared-server/http/compute-http-idle-timeout-seconds.ts';
import type { ApiV1Configuration, ApiV1WebSocketCompression } from '../configuration/api-v1-configuration.ts';

/**
 * Counted after decompression, so it bounds what a small compressed frame can make the server unpack. Bun closes the
 * connection past it; the socket server drops a frame over 128 KiB, far below it, and only a run of those closes.
 */
const MAX_SOCKET_MESSAGE_BYTES = 1_048_576;

/** Bun answers a longer body with a bare 413. The payload of a command the AppInbox can run holds 64 KiB at most. */
const MAX_REQUEST_BODY_BYTES = 1_048_576;

export interface ApiBunServeHandlers<TFetch, TWebSocket extends object> {
    readonly fetch: TFetch;
    readonly websocket: TWebSocket;
}

/** Bun's name for the server's context (`compress`) and for the client's (`decompress`). */
export interface ApiBunSocketCompression {
    readonly compress: 'dedicated' | 'shared';
    readonly decompress: 'dedicated' | 'shared';
}

export interface ApiBunServeOptions<TFetch, TWebSocket extends object> {
    readonly hostname: string;
    readonly port: number;
    readonly idleTimeout: number;
    readonly maxRequestBodySize: number;
    readonly fetch: TFetch;
    readonly websocket: TWebSocket & {
        readonly closeOnBackpressureLimit: true;
        readonly maxPayloadLength: number;
        readonly perMessageDeflate: false | ApiBunSocketCompression;
    };
}

/**
 * Past its backpressure limit Bun drops a frame while the socket stays open, so later frames would arrive after a
 * silent hole. Closing the socket instead turns the overflow into a disconnect the client observes and reconnects
 * from; the dropped frame itself is already a failed send for the delivery accounting.
 */
export function toApiBunServeOptions<TFetch, TWebSocket extends object>(
    configuration: Pick<ApiV1Configuration, 'http' | 'appInbox'>,
    handlers: ApiBunServeHandlers<TFetch, TWebSocket>
): ApiBunServeOptions<TFetch, TWebSocket> {
    return {
        hostname: configuration.http.hostname,
        port: configuration.http.port,
        idleTimeout: computeHttpIdleTimeoutSeconds(configuration.appInbox.completionWait.maxElapsedMs),
        maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
        fetch: handlers.fetch,
        websocket: {
            ...handlers.websocket,
            closeOnBackpressureLimit: true,
            maxPayloadLength: MAX_SOCKET_MESSAGE_BYTES,
            perMessageDeflate: toApiBunSocketCompression(configuration.http.webSocketCompression)
        }
    };
}

function toApiBunSocketCompression(compression: ApiV1WebSocketCompression): false | ApiBunSocketCompression {
    return compression === 'off' ? false : { compress: compression, decompress: compression };
}
