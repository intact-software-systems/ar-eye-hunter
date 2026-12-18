import { channel, tracingChannel, type Channel, type ChannelListener } from 'node:diagnostics_channel';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

import { isNonnegativeNumber } from '../../../../packages/shared-test/rallar-bb-test/browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isApiJsonObject, type ApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';

import { bindHeartbeatQuery } from './heartbeat/observe-heartbeats.ts';
import { PostgresTransactionLeases } from './postgres-transaction-leases.ts';
import { ahead, assignments, leaseWaits, transactionPicks } from './postgres-wait-queue.ts';
import { readLivenessCapture } from './read-liveness-capture.ts';
import {
    batchAdmissions,
    generationReads,
    readReservationMode,
    renewalRoutes,
    reservedReads
} from './rtc-pool-reservation.ts';
import { bindRenewalQuery } from './topology-health/observe-topology-health.ts';

export interface PoolWait {
    readonly waiting: number;
    readonly leased: number;
    readonly idle: number;
    readonly opening: number;
    readonly connections: number;
}

interface Dispatch {
    readonly finishRenewal: ReturnType<typeof bindRenewalQuery>;
    readonly phase: ReturnType<typeof bindHeartbeatQuery>;
    wait?: PoolWait;
    deferredAt?: number;
}

interface PoolObservation {
    readonly transactions: PostgresTransactionLeases;
    readonly captureRenewal?: typeof bindRenewalQuery;
    readonly captureHeartbeat?: typeof bindHeartbeatQuery;
    observe(source: Channel, receive: (payload: ApiJsonObject) => void): void;
    write(record: object): void;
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
    function observe(source: Channel, receive: (payload: ApiJsonObject) => void): void {
        const listener: ChannelListener = (payload) => {
            if (isApiJsonObject(payload)) {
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

    const capture = readLivenessCapture(process.env);
    const pool: PoolObservation = {
        ...(capture && { captureRenewal: bindRenewalQuery, captureHeartbeat: bindHeartbeatQuery }),
        transactions: new PostgresTransactionLeases(),
        observe,
        write(record) {
            buffer += JSON.stringify(record) + '\n';
        }
    };
    observeTransactions(pool);
    observeQueries(pool);
    const reserve = readReservationMode(process.env);
    const treatment = process.env.RALLAR_BLACK_BOX_SCHEDULING_DELAY;
    if (treatment !== undefined) {
        const { replayRtcSchedulingDelay } = await import('./replay-rtc-scheduling-delay.ts');
        await replayRtcSchedulingDelay(directory, treatment, reserve);
    }
}

function observeTransactions(pool: PoolObservation): void {
    const { transactions, captureHeartbeat } = pool;
    const transaction = tracingChannel('postgres:transaction');

    const transactionPhases = new WeakMap<object, NonNullable<ReturnType<typeof bindHeartbeatQuery>>>();
    pool.observe(transaction.start, (trace) => {
        transactions.begin(trace);
        const phase = captureHeartbeat?.();
        if (phase) {
            transactionPhases.set(trace, phase);
        }
    });
    pool.observe(transaction.asyncEnd, (trace) => {
        const record = transactions.finish(trace);
        if (record) {
            const phase = transactionPhases.get(trace);
            phase?.('transaction-wait', record.waitedMs);
            phase?.('transaction-held', record.heldMs);
            pool.write(record);
        }
    });
}

function observeQueries(pool: PoolObservation): void {
    const { captureHeartbeat } = pool;
    const query = tracingChannel('postgres:query');
    const dispatches = new WeakMap<object, Dispatch>();
    const active: object[] = [];
    pool.observe(query.start, (trace) => {
        const finishRenewal = pool.captureRenewal?.();
        if (finishRenewal) {
            renewalRoutes.set(trace, { poolMax: null, reserved: null });
        }
        dispatches.set(trace, { phase: captureHeartbeat?.(), finishRenewal });
        active.push(trace);
    });
    pool.observe(channel('postgres:pool'), (event) => {
        recordPoolLease(pool, event);
        const current = active.at(-1);
        const dispatch = current && dispatches.get(current);
        if (dispatch && event.event === 'wait' && isApiJsonObject(event.stats)) {
            dispatch.wait = readWait(event.stats);
        }
    });
    pool.observe(query.end, (trace) => {
        if (active.at(-1) !== trace) {
            return;
        }
        active.pop();
        const dispatch = dispatches.get(trace);
        if (dispatch && trace.sent === null) {
            dispatch.deferredAt = performance.now();
        }
    });
    pool.observe(query.asyncEnd, (trace) => {
        const dispatch = dispatches.get(trace);
        dispatches.delete(trace);
        recordQuery(pool, trace, dispatch);
    });
}

function recordPoolLease(pool: PoolObservation, event: ApiJsonObject): void {
    if (
        event.event === 'lease' &&
        (event.kind === 'reserve' || event.kind === 'transaction') && isNonnegativeNumber(event.waited)
    ) {
        pool.transactions.acquire(event, event.waited);
        pool.write({
            kind: 'lease',
            atEpochMs: Date.now(),
            leaseKind: event.kind,
            waitedMs: event.waited
        });
    }
    if (event.event === 'release') {
        pool.transactions.release(event);
    }
}

function recordQuery(pool: PoolObservation, trace: ApiJsonObject, dispatch: Dispatch | undefined): void {
    const { transactions } = pool;

    const { queued, sent, firstByte, complete } = trace;
    if (
        !dispatch || !isNonnegativeNumber(queued) || !isNonnegativeNumber(sent) ||
        !isNonnegativeNumber(firstByte) || !isNonnegativeNumber(complete) ||
        sent < queued || firstByte < sent || complete < firstByte
    ) {
        transactions.query(trace, null);
        return;
    }
    transactions.query(trace, { queued, sent, firstByte, complete });
    const window = { queued, sent };
    const { job, wait, deferredMs, leaseWaitMs } = readAdmission(trace, dispatch, window);
    const assigned = assignments.get(trace);
    const timing = {
        assignmentMs: inPreSendWindow(assigned, window) ? assigned - queued : null,
        queryPreSendMs: sent - queued,
        queryResponseMs: firstByte - sent,
        queryCompletionMs: complete - firstByte
    };
    dispatch.phase?.('query-pre-send', timing.queryPreSendMs);
    dispatch.phase?.('query-response', timing.queryResponseMs);
    if (dispatch.finishRenewal) {
        const route = renewalRoutes.get(trace) ?? { poolMax: null, reserved: null };
        dispatch.finishRenewal({
            ...timing,
            waiting: wait?.waiting ?? null,
            ...route
        }, leaseWaitMs);
    }
    pool.write({
        kind: 'query',
        generationRead: generationReads.has(trace),
        reserved: reservedReads.has(trace),
        atEpochMs: Date.now(),
        ahead: ahead.get(job) ?? null,
        transactionPick: transactionPicks.get(job) ?? null,
        ...timing,
        ...(leaseWaitMs !== undefined && { leaseWaitMs, assignmentMs: leaseWaitMs }),
        deferredMs,
        ...(wait ?? { waiting: null, leased: null, idle: null, opening: null, connections: null })
    });
}

interface PreSendWindow {
    readonly queued: number;
    readonly sent: number;
}

function inPreSendWindow(at: number | undefined, window: PreSendWindow): at is number {
    return at !== undefined && at >= window.queued && at <= window.sent;
}

interface QueryAdmission {
    readonly job: object;
    readonly wait: PoolWait | undefined;
    readonly deferredMs: number | null;
    readonly leaseWaitMs?: number;
}

// Reserved batches wait before query dispatch. Other deferrals include scheduling.
function readAdmission(trace: object, dispatch: Dispatch, window: PreSendWindow): QueryAdmission {
    const admission = batchAdmissions.get(trace);
    if (admission) {
        const wait = leaseWaits.get(admission.job);
        return {
            job: admission.job,
            wait,
            deferredMs: wait ? admission.leaseWaitMs : null,
            leaseWaitMs: admission.leaseWaitMs
        };
    }
    const end = dispatch.deferredAt;
    const deferredMs = inPreSendWindow(end, window) ? window.sent - end : null;
    return { job: trace, wait: dispatch.wait, deferredMs };
}

function readWait(stats: ApiJsonObject): PoolWait | undefined {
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
