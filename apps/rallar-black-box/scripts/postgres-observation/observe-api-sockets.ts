import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface ApiSocket {
    close(code?: number, reason?: string): void;
}

interface SocketHandlers {
    open(socket: ApiSocket): void;
    close(socket: ApiSocket, code: number, reason: string): void;
}

export function observeApiSockets(directory: string, handlers: SocketHandlers): void {
    const path = join(directory, 'socket.jsonl');
    writeFileSync(path, '', { mode: 0o600, flag: 'wx' });
    const sockets = new WeakMap<ApiSocket, number>();
    let ordinal = 0;
    const { open, close } = handlers;

    function record(kind: 'open' | 'close-requested' | 'close', socket: number, code: number | null): void {
        appendFileSync(path, JSON.stringify({ kind, socket, atEpochMs: Date.now(), code }) + '\n');
    }

    handlers.open = function (ws) {
        const socket = ++ordinal;
        sockets.set(ws, socket);
        record('open', socket, null);
        const request = ws.close;
        ws.close = function (...args) {
            record('close-requested', socket, args[0] ?? null);
            return request.apply(this, args);
        };
        return open.call(this, ws);
    };
    handlers.close = function (ws, code, reason) {
        const socket = sockets.get(ws);
        if (socket !== undefined) {
            record('close', socket, code);
        }
        return close.call(this, ws, code, reason);
    };
}
