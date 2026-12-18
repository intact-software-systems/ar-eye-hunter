import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { RtcPoolReservation, type RtcReservationMode } from './rtc-pool-reservation.ts';

export interface PoolWait {
    readonly waiting: number;
    readonly leased: number;
    readonly idle: number;
    readonly opening: number;
    readonly connections: number;
}

export const leaseWaits = new WeakMap<object, PoolWait>();

interface Job {
    readonly lease?: boolean;
    readonly kind?: 'transaction' | 'reserve';
    readonly q?: { readonly trace?: object; };
}

interface Waiting {
    readonly length: number;
    peek(): Job | undefined;
    push(job: Job): number;
    shift(): Job;
    remove(matches: (job: Job) => boolean): boolean;
    take(): Job[];
}

interface Ahead {
    readonly head: 'query' | 'transaction' | 'reserve' | null;
    readonly queries: number;
    readonly transactions: number;
    readonly reserves: number;
}

export const ahead = new WeakMap<object, Ahead>();
export const assignments = new WeakMap<object, number>();
let enabled = false;

interface TransactionPick {
    readonly connections: number;
    readonly opening: number;
    leased: number;
    inflight: number;
    unavailable: number;
    typesPending: boolean;
}

export const transactionPicks = new WeakMap<object, TransactionPick>();

interface PickInput {
    readonly arrival: Job;
    readonly head: Job;
    readonly connections: number;
    readonly opening: number;
}

interface PickObserver {
    inspect(leased: boolean, usable: boolean): void;
    typesPending(): void;
    blocked(): void;
}

// Only the first pick in an arriving query or lease's synchronous drain concerns its original head.
// A successful pick discards the counters. On failure every usable connection was nonquiet,
// since the driver always grants a lease a usable quiet connection.
export function observePick({ arrival, head, connections, opening }: PickInput): PickObserver | undefined {
    const trace = arrival.lease ? arrival : arrival.q?.trace;
    if (!trace || (head.kind !== 'transaction' && head.kind !== 'reserve') || ahead.get(trace)?.head !== head.kind) {
        return;
    }
    const counts: TransactionPick = {
        connections,
        opening,
        leased: 0,
        inflight: 0,
        unavailable: 0,
        typesPending: false
    };
    return {
        inspect(leased: boolean, usable: boolean): void {
            if (leased) {
                counts.leased++;
            }
            else if (usable) {
                counts.inflight++;
            }
            else {
                counts.unavailable++;
            }
        },
        typesPending(): void {
            counts.typesPending = true;
        },
        blocked(): void {
            transactionPicks.set(trace, counts);
        }
    };
}

let reservationMode: RtcReservationMode = 'shared';

export function enableQueueObservation(mode: RtcReservationMode): void {
    reservationMode = mode;
    enabled = true;
}

// The verified client must load the driver before we can verify its identity.
// Only pools created afterwards on the disposable replicas receive observers.
export function observeWaiting(waiting: Waiting): Waiting {
    if (!enabled) {
        return waiting;
    }
    const counts = { queries: 0, transactions: 0, reserves: 0 };
    function count(job: Job, delta: number): void {
        if (!job.lease) {
            counts.queries += delta;
        }
        else if (job.kind === 'transaction') {
            counts.transactions += delta;
        }
        else if (job.kind === 'reserve') {
            counts.reserves += delta;
        }
    }
    const { push, shift, remove, take } = waiting;
    waiting.push = (job) => {
        const head = waiting.peek();
        const trace = job.lease ? job : job.q?.trace;
        if (trace && waiting.length === counts.queries + counts.transactions + counts.reserves) {
            ahead.set(trace, { ...counts, head: head ? head.kind ?? 'query' : null });
        }
        count(job, 1);
        return push(job);
    };
    waiting.shift = () => {
        const job = shift();
        count(job, -1);
        return job;
    };
    waiting.remove = (matches) =>
        remove((job) => {
            if (!matches(job)) {
                return false;
            }
            count(job, -1);
            return true;
        });
    waiting.take = () => {
        counts.queries = counts.transactions = counts.reserves = 0;
        return take();
    };
    return waiting;
}

export function createRtcReservation(
    acquire: ConstructorParameters<typeof RtcPoolReservation>[0],
    max: number
): RtcPoolReservation | undefined {
    return enabled ? new RtcPoolReservation(acquire, max, reservationMode) : undefined;
}

export function recordAssignment(trace?: object): void {
    if (enabled && trace) {
        assignments.set(trace, performance.now());
    }
}

interface Builder {
    onLoad(
        options: { filter: RegExp; },
        read: (args: { path: string; }) => { contents: string; loader: 'js' | 'ts'; } | undefined
    ): void;
}

export function installQueueObservation(): void {
    const runtime: object = globalThis;
    if (
        !('Bun' in runtime) || !runtime.Bun || typeof runtime.Bun !== 'object' ||
        !('plugin' in runtime.Bun) || typeof runtime.Bun.plugin !== 'function'
    ) {
        throw new Error('Pool observation requires Bun');
    }
    const pool = fileURLToPath(new URL('./pool.js', import.meta.resolve('postgres')));
    const adapter = fileURLToPath(new URL('../../../api-v1/src/db/postgres-sql-adapter.ts', import.meta.url));
    runtime.Bun.plugin({
        name: 'postgres-wait-queue',
        setup(builder: Builder) {
            // postgres.js traces the parent batch but writes exchanges for its parts.
            // Observe send and first byte on the first exchange. Completion stays with the parent.
            builder.onLoad({ filter: /postgres\/src\/connection\.js$/ }, ({ path }) => {
                const source = readFileSync(path, 'utf8');
                const anchor = '      x.batch = b\n';
                if (path !== fileURLToPath(new URL('./connection.js', import.meta.resolve('postgres'))) ||
                    source.split(anchor).length !== 2) {
                    throw new Error('Unexpected PostgreSQL batch layout');
                }
                return {
                    contents: source.replace(anchor, anchor + '      if (i === 0 && query.trace) x.trace = query.trace\n'),
                    loader: 'js'
                };
            });
            builder.onLoad({ filter: /postgres-sql-adapter\.ts$/ }, ({ path }) => {
                const source = readFileSync(path, 'utf8');
                if (path !== adapter || reservationMode === 'shared') {
                    return { contents: source, loader: 'ts' };
                }
                const anchor = 'const pending = run(';
                if (source.split(anchor).length !== 2) {
                    throw new Error('Unexpected PostgreSQL statement entry');
                }
                const hook = fileURLToPath(new URL('./rtc-pool-reservation.ts', import.meta.url));
                const scoped = source.replace(anchor, `const pending = withRtcStatement(stringsOrValues.join(' '), run, `);
                return {
                    contents: 'import { withRtcStatement } from ' + JSON.stringify(hook) + '\n' + scoped,
                    loader: 'ts'
                };
            });
            builder.onLoad({ filter: /postgres\/src\/pool\.js$/ }, ({ path }) => {
                if (path !== pool) {
                    return;
                }
                let source = readFileSync(path, 'utf8');
                function replaceOnce(anchor: string, replacement: string): void {
                    if (source.split(anchor).length !== 2) {
                        throw new Error('Unexpected PostgreSQL pool layout at ' + anchor);
                    }
                    source = source.replace(anchor, replacement);
                }
                replaceOnce(
                    '  async function lease(kind) {',
                    `  async function lease(kind, protecting = false) {
    if (kind === 'reserve' && !protecting) {
      const borrowed = rtcReserve?.borrowBatch()
      if (borrowed) return borrowed
    }`
                );
                replaceOnce(
                    '  return pool\n',
                    '  const rtcReserve = createRtcReservation(() => lease(\'reserve\',true),options.max)\n  return pool\n'
                );
                replaceOnce(
                    'const free = !lease',
                    'if (!lease && rtcReserve?.route(q,built.text)) return\n    const free = !lease'
                );
                replaceOnce(
                    'const run = c => (q.connection = c, c.batch(q, parts)',
                    `if (lease) rtcReserve?.observeBatch(lease, q, parts)
    const run = c => (q.connection = c, c.batch(q, parts)`
                );
                replaceOnce(
                    '    if (ending)\n      return ending',
                    '    void rtcReserve?.release()\n    if (ending)\n      return ending'
                );
                replaceOnce('  function close() {', '  function close() {\n    void rtcReserve?.release()');
                replaceOnce('waiting = Queue()', 'waiting = observeWaiting(Queue())');
                replaceOnce(
                    'waiting.push(wait({ lease: true, kind, resolve, reject, queued: listened(channels.pool) ? now() : 0 }))\n      drain()',
                    `const job = wait({ lease: true, kind, resolve, reject, queued: listened(channels.pool) ? now() : 0 })
      waiting.push(job)
      drain(job)
      if (rtcReserve && waiting.length) leaseWaits.set(job, pool.stats)`
                );
                replaceOnce(
                    '    c.lease = x',
                    '    c.lease = x\n    if (rtcReserve) recordLeaseAssignment(x, { job, leaseWaitMs: now() - job.queued, protected: false })'
                );
                replaceOnce('job.q.connection = c', 'recordAssignment(job.q.trace)\n    job.q.connection = c');
                replaceOnce('waiting.push(wait(job))\n    drain()', 'waiting.push(wait(job))\n    drain(job)');
                replaceOnce('function drain()', 'function drain(arrival)');
                replaceOnce(
                    ', c = pick(job)',
                    `, probe = arrival && observePick({ arrival, head: job, connections: connections.size, opening })
          , c = pick(job, probe)
      arrival = undefined`
                );
                replaceOnce('function pick(job)', 'function pick(job, probe)');
                replaceOnce('return (eager || need(), null)', 'return (probe?.typesPending(), eager || need(), null)');
                replaceOnce('const free = usable(c)', 'const free = usable(c)\n      probe?.inspect(!!c.lease, free)');
                replaceOnce(
                    'if (!c && !copying(job))\n        break',
                    `if (!c && !copying(job)) {
        probe?.blocked()
        break
      }`
                );
                const hooks = 'import { createRtcReservation, observeWaiting, observePick, recordAssignment, leaseWaits } from ' +
                    JSON.stringify(fileURLToPath(import.meta.url)) + '\n';
                const observer = fileURLToPath(new URL('./rtc-pool-reservation.ts', import.meta.url));
                const admission = 'import { recordLeaseAssignment } from ' +
                    JSON.stringify(observer) + '\n';
                return { contents: hooks + admission + source, loader: 'js' };
            });
        }
    });
}
