import { channel, tracingChannel, type Channel, type ChannelListener } from 'node:diagnostics_channel';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { bindHeartbeatQuery } from './heartbeat/observe-heartbeats.ts';
import { generationReads, readRtcReserve, reservedReads } from './rtc-pool-reservation.ts';

import { isNonnegativeNumber } from '../../../../packages/shared-test/rallar-bb-test/browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isApiJsonObject, type ApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';

import { PostgresTransactionLeases } from './postgres-transaction-leases.ts';
import { ahead, assignments, transactionPicks } from './postgres-wait-queue.ts';

interface Wait {
    readonly waiting: number;
    readonly leased: number;
    readonly idle: number;
    readonly opening: number;
    readonly connections: number;
}

interface Dispatch {
    readonly phase: ReturnType<typeof bindHeartbeatQuery>;
    wait?: Wait;
    deferredAt?: number;
}

async function observePostgresPool(directory: string): Promise<void> {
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
    function observe(source: Channel, receive: (payload: object) => void): void {
        const listener: ChannelListener = (payload) => {
            if (payload && typeof payload === 'object') {
                receive(payload);
            }
        };
        subscriptions.set(source, listener);
        source.subscribe(listener);
    }
    process.once('exit', () => {
        for (const [source, listener] of subscriptions) {
            source.unsubscribe(listener);
        }
        flush();
    });

    const transaction = tracingChannel('postgres:transaction');
    const transactions = new PostgresTransactionLeases();
    const transactionPhases = new WeakMap<object, NonNullable<ReturnType<typeof bindHeartbeatQuery>>>();
    observe(transaction.start, (trace) => {
        transactions.begin(trace);
        const phase = bindHeartbeatQuery();
        if (phase) {
            transactionPhases.set(trace, phase);
        }
    });
    observe(transaction.asyncEnd, (trace) => {
        const record = transactions.finish(trace);
        if (record) {
            const phase = transactionPhases.get(trace);
            phase?.('transaction-wait', record.waitedMs);
            phase?.('transaction-held', record.heldMs);
            buffer += JSON.stringify(record) + '\n';
        }
    });
    const query = tracingChannel('postgres:query');
    const dispatches = new WeakMap<object, Dispatch>();
    const active: object[] = [];
    observe(query.start, (trace) => {
        dispatches.set(trace, { phase: bindHeartbeatQuery() });
        active.push(trace);
    });
    observe(channel('postgres:pool'), (event) => {
        if (!('event' in event)) {
            return;
        }
        if (
            event.event === 'lease' && 'kind' in event && 'waited' in event &&
            (event.kind === 'reserve' || event.kind === 'transaction') && isNonnegativeNumber(event.waited)
        ) {
            transactions.acquire(event, event.waited);
            buffer += JSON.stringify({
                kind: 'lease',
                atEpochMs: Date.now(),
                leaseKind: event.kind,
                waitedMs: event.waited
            }) + '\n';
        }
        if (event.event === 'release') {
            transactions.release(event);
        }
        const current = active.at(-1);
        const dispatch = current && dispatches.get(current);
        if (dispatch && event.event === 'wait' && 'stats' in event && isApiJsonObject(event.stats)) {
            dispatch.wait = readWait(event.stats);
        }
    });
    observe(query.end, (trace) => {
        if (active.at(-1) !== trace) {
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
            !('queued' in trace && 'sent' in trace && 'firstByte' in trace && 'complete' in trace)
        ) {
            transactions.query(trace, null);
            return;
        }
        const dispatch = dispatches.get(trace);
        dispatches.delete(trace);
        const { queued, sent, firstByte, complete } = trace;
        if (
            !dispatch || !isNonnegativeNumber(queued) || !isNonnegativeNumber(sent) ||
            !isNonnegativeNumber(firstByte) || !isNonnegativeNumber(complete) ||
            sent < queued || firstByte < sent || complete < firstByte
        ) {
            transactions.query(trace, null);
            return;
        }
        // A deferred write may also reflect a lease's promise chain. Only a synchronous wait event
        // supplies queue pressure evidence, and neither timestamp reports ordinary query assignment.
        const end = dispatch.deferredAt;
        transactions.query(trace, { queued, sent, firstByte, complete });
        dispatch.phase?.('query-pre-send', sent - queued);
        dispatch.phase?.('query-response', firstByte - sent);
        const deferredMs = end !== undefined && queued <= end && end <= sent ? sent - end : null;
        const wait = deferredMs === null ? undefined : dispatch.wait;
        const assigned = assignments.get(trace);
        buffer += JSON.stringify({
            kind: 'query',
            generationRead: generationReads.has(trace),
            reserved: reservedReads.has(trace),
            atEpochMs: Date.now(),
            ahead: ahead.get(trace) ?? null,
            transactionPick: transactionPicks.get(trace) ?? null,
            assignmentMs: assigned !== undefined && assigned >= queued && assigned <= sent ? assigned - queued : null,
            queryPreSendMs: sent - queued,
            queryResponseMs: firstByte - sent,
            queryCompletionMs: complete - firstByte,
            deferredMs,
            ...(wait ?? { waiting: null, leased: null, idle: null, opening: null, connections: null })
        }) + '\n';
    });
    const reserve = readRtcReserve(process.env);
    const treatment = process.env.RALLAR_BLACK_BOX_SCHEDULING_DELAY;
    if (treatment !== undefined) {
        const { replayRtcSchedulingDelay } = await import('./replay-rtc-scheduling-delay.ts');
        await replayRtcSchedulingDelay(directory, treatment, reserve);
    }
}

function readWait(stats: ApiJsonObject): Wait | undefined {
    const { waiting, leased, idle, opening, connections } = stats;
    if (
        isNonnegativeNumber(waiting) && isNonnegativeNumber(leased) && isNonnegativeNumber(idle) &&
        isNonnegativeNumber(opening) && isNonnegativeNumber(connections)
    ) {
        return { waiting, leased, idle, opening, connections };
    }
}

const directory = process.env.RALLAR_BLACK_BOX_POOL_DIR;
if (directory) {
    await observePostgresPool(directory);
}
