import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface ApiSocket {
    close(code?: number, reason?: string): void;
    send(data: string | ArrayBufferView | ArrayBuffer, compress?: boolean): number;
}

interface SocketHandlers {
    open(socket: ApiSocket): void;
    message(socket: ApiSocket, data: string | ArrayBufferView): void;
    drain?(socket: ApiSocket): void;
    close(socket: ApiSocket, code: number, reason: string): void;
}

interface Activity {
    readonly socket: number;
    lastActivityAtEpochMs: number;
    sent: boolean;
}

export function observeApiSockets(directory: string, handlers: SocketHandlers): void {
    const path = join(directory, 'socket.jsonl');
    writeFileSync(path, '', { mode: 0o600, flag: 'wx' });
    const sockets = new WeakMap<ApiSocket, Activity>();
    let ordinal = 0;
    const { open, close, message, drain } = handlers;

    function record(kind: string, state: Activity, code: number | null = null): void {
        const { socket, lastActivityAtEpochMs } = state;
        appendFileSync(
            path,
            JSON.stringify({ kind, socket, atEpochMs: Date.now(), code, lastActivityAtEpochMs }) + '\n'
        );
    }

    handlers.open = function (ws) {
        const state: Activity = { socket: ++ordinal, lastActivityAtEpochMs: Date.now(), sent: false };
        sockets.set(ws, state);
        record('open', state);
        const request = ws.close;
        ws.close = function (...args) {
            record('close-requested', state, args[0]);
            return request.apply(this, args);
        };
        const send = ws.send;
        ws.send = function (...args) {
            let result: number;
            try {
                result = send.apply(this, args);
            }
            catch (error) {
                record('send-error', state);
                throw error;
            }
            // Bun accepts -1 into its buffer. A zero can also mean an already closed socket.
            if (result === 0) {
                record('dropped', state);
                return result;
            }
            state.lastActivityAtEpochMs = Date.now();
            if (result === -1) {
                record('backpressure', state);
            }
            else if (!state.sent) {
                record('sent', state);
            }
            state.sent = true;
            return result;
        };
        return open.call(this, ws);
    };
    handlers.message = function (ws, data) {
        const state = sockets.get(ws);
        if (state) {
            state.lastActivityAtEpochMs = Date.now();
        }
        return message.call(this, ws, data);
    };
    handlers.drain = function (ws) {
        const state = sockets.get(ws);
        if (state) {
            record('drain', state);
        }
        return drain?.call(this, ws);
    };
    handlers.close = function (ws, code, reason) {
        const state = sockets.get(ws);
        if (state) {
            record('close', state, code);
        }
        return close.call(this, ws, code, reason);
    };
}
