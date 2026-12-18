import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface ApiSocket {
    close(code?: number, reason?: string): void;
    send(data: string | ArrayBufferView | ArrayBuffer, compress?: boolean): number;
}

interface SocketHandlers {
    open(socket: ApiSocket): void;
    message(socket: ApiSocket, data: string | ArrayBufferView): void;
    ping?(socket: ApiSocket, data: Uint8Array): void | Promise<void>;
    pong?(socket: ApiSocket, data: Uint8Array): void | Promise<void>;
    drain?(socket: ApiSocket): void;
    close(socket: ApiSocket, code: number, reason: string): void;
}

interface Activity {
    readonly socket: number;
    lastActivityAtEpochMs: number;
    sent: number;
    received: number;
}

interface SocketEvent {
    readonly kind: string;
    readonly atEpochMs: number;
    readonly code?: number | null;
}

type RecordActivity = (state: Activity, event: SocketEvent) => void;

export function observeApiSockets(directory: string, handlers: SocketHandlers): void {
    const path = join(directory, 'socket.jsonl');
    writeFileSync(path, '', { mode: 0o600, flag: 'wx' });
    const sockets = new WeakMap<ApiSocket, Activity>();
    let ordinal = 0;
    const { open, close, message, drain } = handlers;

    function record(state: Activity, { kind, atEpochMs, code = null }: SocketEvent): void {
        const { socket, lastActivityAtEpochMs } = state;
        appendFileSync(
            path,
            JSON.stringify({ kind, socket, atEpochMs, code, lastActivityAtEpochMs }) + '\n'
        );
    }

    handlers.open = function (ws) {
        const state: Activity = { socket: ++ordinal, lastActivityAtEpochMs: Date.now(), sent: -1, received: -1 };
        sockets.set(ws, state);
        record(state, { kind: 'open', atEpochMs: state.lastActivityAtEpochMs });
        observeSocketWrites(ws, state, record);
        return open.call(this, ws);
    };
    observeControlFrames(handlers, sockets, record);
    handlers.message = function (ws, data) {
        const state = sockets.get(ws);
        if (state) {
            state.lastActivityAtEpochMs = Date.now();
            const second = Math.floor(state.lastActivityAtEpochMs / 1000);
            if (state.received !== second) {
                record(state, { kind: 'received', atEpochMs: state.lastActivityAtEpochMs });
                state.received = second;
            }
        }
        return message.call(this, ws, data);
    };
    handlers.drain = function (ws) {
        const state = sockets.get(ws);
        if (state) {
            record(state, { kind: 'drain', atEpochMs: Date.now() });
        }
        return drain?.call(this, ws);
    };
    handlers.close = function (ws, code, reason) {
        const state = sockets.get(ws);
        if (state) {
            record(state, { kind: 'close', atEpochMs: Date.now(), code });
        }
        return close.call(this, ws, code, reason);
    };
}

function observeSocketWrites(
    ws: ApiSocket,
    state: Activity,
    record: RecordActivity
): void {
    const request = ws.close;
    ws.close = function (...args) {
        record(state, { kind: 'close-requested', atEpochMs: Date.now(), code: args[0] });
        return request.apply(this, args);
    };
    const send = ws.send;
    ws.send = function (...args) {
        let result: number;
        try {
            result = send.apply(this, args);
        }
        catch (error) {
            record(state, { kind: 'send-error', atEpochMs: Date.now() });
            throw error;
        }
        // Bun accepts -1 into its buffer. A zero can also mean an already closed socket.
        if (result === 0) {
            record(state, { kind: 'dropped', atEpochMs: Date.now() });
            return result;
        }
        state.lastActivityAtEpochMs = Date.now();
        if (result === -1) {
            record(state, { kind: 'backpressure', atEpochMs: state.lastActivityAtEpochMs });
        }
        else if (state.sent !== Math.floor(state.lastActivityAtEpochMs / 1000)) {
            record(state, { kind: 'sent', atEpochMs: state.lastActivityAtEpochMs });
        }
        state.sent = Math.floor(state.lastActivityAtEpochMs / 1000);
        return result;
    };
}

function observeControlFrames(
    handlers: SocketHandlers,
    sockets: WeakMap<ApiSocket, Activity>,
    record: RecordActivity
): void {
    // Bun exposes incoming control frames. Do not change application idle time
    // or assume that each pong identifies a specific outbound ping.
    for (const kind of ['ping', 'pong'] as const) {
        const receive = handlers[kind];
        handlers[kind] = function (ws, data) {
            const state = sockets.get(ws);
            if (state) {
                record(state, { kind, atEpochMs: Date.now() });
            }
            return receive?.call(this, ws, data);
        };
    }
}
