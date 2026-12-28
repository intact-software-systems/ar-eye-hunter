import type { ServerTimeResponse } from '../api/api-config.ts';

export const SOCKET_CLOCK_REQUEST_PREFIX = 'rallar.clock.request.v1 ';
export const SOCKET_CLOCK_REPLY_PREFIX = 'rallar.clock.reply.v1 ';

export function socketClockRequest(nonce: string): string {
    return SOCKET_CLOCK_REQUEST_PREFIX + nonce;
}

/** Connection-local control frames live outside the queued application-message namespace. */
export function replyToSocketClockRequest(
    data: string,
    server: Omit<ServerTimeResponse, 'serverNowEpochMs'>,
    now: () => number
): string | undefined {
    if (data.length !== SOCKET_CLOCK_REQUEST_PREFIX.length + 36 || !data.startsWith(SOCKET_CLOCK_REQUEST_PREFIX)) {
        return undefined;
    }
    const nonce = data.slice(SOCKET_CLOCK_REQUEST_PREFIX.length);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(nonce)) {
        return undefined;
    }
    const reading: ServerTimeResponse = {
        serverPeerId: server.serverPeerId,
        serverNowEpochMs: now(),
        build: server.build
    };
    return SOCKET_CLOCK_REPLY_PREFIX + nonce + ' ' + JSON.stringify(reading);
}
