import { appendFileSync } from 'node:fs';

import {
    WsQueueBoxServerCapacityCounts,
    type WsQueueBoxServerRefusalNackOutcome
} from '../../../packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';

/**
 * Preloaded into the API of a run (`bun --preload`): records each native WebSocket write and the bytes the socket still
 * held before it, so no product code changes for the measurement. One JSON row a write: [at, player's address, class,
 * first copy or again, characters, unsent bytes before, Bun's status, the connection's number at this server]. What became of the answer to
 * each refusal, as the server itself counts it: [at, 'refusal', sent | withheld | unaddressed].
 */
type Row = readonly [number, string, string, 'first' | 'again', number, number, number, number];
interface NativeSocket {
    readonly remoteAddress: string;
    getBufferedAmount(): number;
    send(text: string | Uint8Array, compress?: boolean): number;
}

const file = process.env.TRIAL_TAP_FILE!;
const rows: (Row | readonly [number, 'refusal', WsQueueBoxServerRefusalNackOutcome])[] = [];
const written = new WeakMap<object, Set<string>>();
const connections = new WeakMap<object, number>();
let connectionCount = 0;
let isTapped = false;

const recordRefusalNack = WsQueueBoxServerCapacityCounts.prototype.recordRefusalNack;
WsQueueBoxServerCapacityCounts.prototype.recordRefusalNack = function (outcome) {
    rows.push([Date.now(), 'refusal', outcome]);
    recordRefusalNack.call(this, outcome);
};

const serve = Bun.serve;
Bun.serve = ((options: { websocket: { open(socket: NativeSocket): unknown; }; }) => {
    const { websocket } = options;
    const open = websocket.open.bind(websocket);
    return serve({
        ...options,
        websocket: {
            ...websocket,
            open(socket: NativeSocket) {
                connections.set(socket, connectionCount++);
                tapPrototype(Object.getPrototypeOf(socket));
                return open(socket);
            }
        }
    } as never);
}) as unknown as typeof Bun.serve;

function tapPrototype(prototype: NativeSocket): void {
    if (isTapped) {
        return;
    }
    isTapped = true;
    const send = prototype.send;
    prototype.send = function (this: NativeSocket, text, compress) {
        const unsent = this.getBufferedAmount();
        const status = send.call(this, text, compress);
        if (typeof text === 'string') {
            rows.push([
                Date.now(),
                this.remoteAddress,
                toClass(text),
                toCopy(this, text),
                text.length,
                unsent,
                status,
                connections.get(this) ?? -1
            ]);
        }
        return status;
    };
}

function toClass(text: string): string {
    const typeId = /"typeId":"([^"]+)"/.exec(text)?.[1];
    return typeId === undefined
        ? 'clock'
        : typeId.startsWith('al.control.')
        ? 'receipts'
        : typeId.startsWith('trial.')
        ? typeId.split('.')[1]!
        : 'platform';
}

function toCopy(socket: NativeSocket, text: string): 'first' | 'again' {
    const msgId = /"msgId":"([^"]+)"/.exec(text)?.[1];
    const seen = written.get(socket) ?? new Set<string>();
    written.set(socket, seen);
    const copy = msgId !== undefined && seen.has(msgId) ? 'again' : 'first';
    seen.add(msgId ?? '');
    return copy;
}

const flush = (): void => {
    if (rows.length > 0) {
        appendFileSync(file, `${rows.splice(0).map((row) => JSON.stringify(row)).join('\n')}\n`);
    }
};
setInterval(flush, 1000).unref();
process.on('exit', flush);
