import { channel, tracingChannel, type Channel, type ChannelListener } from 'node:diagnostics_channel';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

interface Wait {
    readonly waiting: number;
    readonly leased: number;
    readonly idle: number;
    readonly opening: number;
    readonly connections: number;
}

interface Dispatch {
    wait?: Wait;
    deferredAt?: number;
}

const directory = process.env.RALLAR_BLACK_BOX_POOL_DIR;
if (directory) {
    observePostgresPool(directory);
}

function observePostgresPool(directory: string): void {
    if (!isAbsolute(directory)) {
        throw new Error('RALLAR_BLACK_BOX_POOL_DIR must be absolute');
    }
    mkdirSync(directory, { recursive: true });
    const file = join(directory, 'pool.jsonl');
    writeFileSync(file, '', { mode: 0o600, flag: 'wx' });
    let buffer = '';
    function flush(): void {
        if (buffer) {
            appendFileSync(file, buffer);
            buffer = '';
        }
    }
    setInterval(flush, 250).unref();
    // Bun can collect a subscribed channel before the application imports postgres.
    // Keep the channels and their listeners alive until the final flush.
    const subscriptions = new Map<Channel, ChannelListener>();
    function observe(source: Channel, listener: ChannelListener): void {
        subscriptions.set(source, listener);
        source.subscribe(listener);
    }
    process.once('exit', () => {
        for (const [source, listener] of subscriptions) {
            source.unsubscribe(listener);
        }
        flush();
    });

    const query = tracingChannel('postgres:query');
    const dispatches = new WeakMap<object, Dispatch>();
    const active: object[] = [];
    observe(query.start, (trace) => {
        if (typeof trace === 'object' && trace) {
            dispatches.set(trace, {});
            active.push(trace);
        }
    });
    observe(channel('postgres:pool'), (event) => {
        if (!event || typeof event !== 'object' || !('event' in event)) {
            return;
        }
        if (
            event.event === 'lease' && 'kind' in event && 'waited' in event &&
            (event.kind === 'reserve' || event.kind === 'transaction') && validTime(event.waited)
        ) {
            buffer += JSON.stringify({
                kind: 'lease',
                atEpochMs: Date.now(),
                leaseKind: event.kind,
                waitedMs: event.waited
            }) + '\n';
        }
        const current = active.at(-1);
        const dispatch = current && dispatches.get(current);
        if (dispatch && event.event === 'wait' && 'stats' in event && event.stats && typeof event.stats === 'object') {
            dispatch.wait = readWait(event.stats);
        }
    });
    observe(query.end, (trace) => {
        if (!trace || typeof trace !== 'object' || active.at(-1) !== trace) {
            return;
        }
        active.pop();
        const dispatch = dispatches.get(trace);
        if (dispatch && 'sent' in trace && trace.sent === null) {
            dispatch.deferredAt = performance.now();
        }
    });
    observe(query.asyncEnd, (trace) => {
        if (
            !trace || typeof trace !== 'object' ||
            !('queued' in trace && 'sent' in trace && 'firstByte' in trace && 'complete' in trace)
        ) {
            return;
        }
        const dispatch = dispatches.get(trace);
        dispatches.delete(trace);
        const { queued, sent, firstByte, complete } = trace;
        if (
            !dispatch || !validTime(queued) || !validTime(sent) || !validTime(firstByte) || !validTime(complete) ||
            sent < queued || firstByte < sent || complete < firstByte
        ) {
            return;
        }
        // A deferred write may also reflect a lease's promise chain. Only a synchronous wait event
        // supplies queue pressure evidence, and neither timestamp reports ordinary query assignment.
        const end = dispatch.deferredAt;
        const deferredMs = end !== undefined && queued <= end && end <= sent ? sent - end : null;
        const wait = deferredMs === null ? undefined : dispatch.wait;
        buffer += JSON.stringify({
            kind: 'query',
            atEpochMs: Date.now(),
            queryPreSendMs: sent - queued,
            queryResponseMs: firstByte - sent,
            queryCompletionMs: complete - firstByte,
            deferredMs,
            waiting: wait?.waiting ?? null,
            leased: wait?.leased ?? null,
            idle: wait?.idle ?? null,
            opening: wait?.opening ?? null,
            connections: wait?.connections ?? null
        }) + '\n';
    });
}

function validTime(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function readWait(stats: object): Wait | undefined {
    if (
        !('waiting' in stats && 'leased' in stats && 'idle' in stats &&
            'opening' in stats && 'connections' in stats)
    ) {
        return;
    }
    const { waiting, leased, idle, opening, connections } = stats;
    if (validTime(waiting) && validTime(leased) && validTime(idle) && validTime(opening) && validTime(connections)) {
        return { waiting, leased, idle, opening, connections };
    }
}
