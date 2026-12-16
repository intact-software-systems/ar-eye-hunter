import {
    rtcTransactionOwners,
    type RtcTransaction
} from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/rtc-transaction.ts';

interface Lease {
    readonly acquired: number;
    readonly waitedMs: number;
    backendPid: number | null;
    queryCount: number;
    responseMs: number;
}

// The driver can grant the next lease on this connection before the previous
// transaction's asyncEnd. Keep the released span separate until its outcome arrives.
export class PostgresTransactionLeases {
    private readonly owners = new WeakMap<object, RtcTransaction['owner']>();
    private readonly held = new Map<number, Lease>();
    private readonly released = new Map<number, { lease: Lease; atEpochMs: number; heldMs: number; }>();

    begin(trace: object): void {
        this.owners.set(trace, transactionOwner(new Error().stack ?? ''));
    }

    acquire(event: object, waitedMs: number): void {
        const connection = transactionConnection(event);
        if (connection === undefined) {
            return;
        }
        this.held.set(connection, {
            acquired: performance.now(),
            waitedMs,
            backendPid: null,
            queryCount: 0,
            responseMs: 0
        });
    }

    query(trace: object, responseMs: number): void {
        if (!('connection' in trace) || typeof trace.connection !== 'number') {
            return;
        }
        const lease = this.held.get(trace.connection);
        if (!lease) {
            return;
        }
        lease.queryCount++;
        lease.responseMs += responseMs;
        if ('result' in trace && trace.result && typeof trace.result === 'object' && 'state' in trace.result) {
            const state = trace.result.state;
            if (state && typeof state === 'object' && 'pid' in state && typeof state.pid === 'number') {
                lease.backendPid = state.pid;
            }
        }
    }

    release(event: object): void {
        const connection = transactionConnection(event);
        if (connection === undefined) {
            return;
        }
        const lease = this.held.get(connection);
        if (lease) {
            this.held.delete(connection);
            this.released.set(connection, { lease, atEpochMs: Date.now(), heldMs: performance.now() - lease.acquired });
        }
    }

    finish(trace: object): RtcTransaction | undefined {
        if (!('connection' in trace) || typeof trace.connection !== 'number' || !('outcome' in trace)) {
            return;
        }
        const span = this.released.get(trace.connection);
        if (!span) {
            return;
        }
        this.released.delete(trace.connection);
        const { lease, atEpochMs, heldMs } = span;
        const { outcome } = trace;
        return {
            kind: 'transaction',
            atEpochMs,
            waitedMs: lease.waitedMs,
            heldMs,
            backendPid: lease.backendPid,
            queryCount: lease.queryCount,
            responseMs: lease.responseMs,
            owner: this.owners.get(trace) ?? 'unknown',
            outcome: outcome === 'commit' || outcome === 'rollback' || outcome === 'prepare' ? outcome : 'unknown'
        };
    }
}

// Attribute only known synchronous callers. Never persist stack frames or SQL.
function transactionOwner(stack: string): RtcTransaction['owner'] {
    for (const frame of stack.split('\n')) {
        if (frame.includes('/shared-server/postgres/read-postgres-snapshot.ts')) {
            return 'snapshot';
        }
        for (const owner of rtcTransactionOwners) {
            if (
                frame.includes('/shared-server/' + owner + '/') ||
                frame.includes('/shared-server/rallar-system/' + owner + '/')
            ) {
                return owner;
            }
        }
    }
    return 'unknown';
}

function transactionConnection(event: object): number | undefined {
    if (
        'kind' in event && event.kind === 'transaction' && 'connection' in event && typeof event.connection === 'number'
    ) {
        return event.connection;
    }
}
