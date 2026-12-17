import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { connectDisposablePostgres } from './connect-disposable-postgres.ts';
import { successfulEnqueueTime } from './successful-enqueue-time.ts';

export async function replayRtcSchedulingDelay(
    directory: string,
    mode: string,
    assignments: WeakMap<object, number>
): Promise<void> {
    const dispatchMode = mode === 'dispatch-control' || mode === 'sustained';
    const { PORT, RALLAR_BLACK_BOX_STORAGE_DIR: storage, VITE_RALLAR_API_BASE_URL: primary } = process.env;
    if (
        !storage || !PORT || !primary || !/^http:\/\/127\.0\.0\.1:\d+$/.test(primary) ||
        process.env.RALLAR_API_BASE_URL !== 'http://127.0.0.1:' + PORT ||
        directory !== join(storage, 'api-' + PORT) || !process.env.RALLAR_BLACK_BOX_SIGNALING_SCHEDULE ||
        process.env.RALLAR_SQL_BACKEND !== 'postgres' || process.env.RALLAR_BLACK_BOX_WRITE_PRESSURE !== undefined ||
        (mode !== 'control' && mode !== 'stall' && !dispatchMode)
    ) {
        throw new Error('Scheduling treatment requires one isolated local PostgreSQL fleet');
    }
    if (PORT !== new URL(primary).port) {
        return;
    }
    const { sql } = await connectDisposablePostgres('rtc-scheduling-delay');
    try {
        if (dispatchMode) {
            // This lazy query never executes. It exposes the verified client's Query prototype.
            observeAssignment(sql`select 1`, assignments);
        }
    }
    finally {
        await sql.end();
    }
    if (dispatchMode) {
        const { ALInboundAdmittedDelivery } = await import(
            '../../../../packages/shared/alm/inbound/al-inbound-admitted-delivery.ts'
        );
        const { observeRtcDispatch } = await import('./observe-rtc-dispatch.ts');
        observeRtcDispatch(ALInboundAdmittedDelivery.prototype, mode, console.info);
        return;
    }
    replayFirstEnqueue(directory, mode);
}

// postgres 4.1.1 pool.run assigns q.connection immediately before c.send. Capture the
// first assignment, restoring the driver's ordinary own data property before it continues.
function observeAssignment(query: object, assignments: WeakMap<object, number>): void {
    const prototype = Object.getPrototypeOf(query);
    if (!prototype || prototype === Object.prototype || 'connection' in query) {
        throw new Error('Unexpected PostgreSQL query layout');
    }
    Object.defineProperty(prototype, 'connection', {
        configurable: true,
        set(this: { readonly trace: object | null; }, value: object) {
            if (this.trace) {
                assignments.set(this.trace, performance.now());
            }
            Object.defineProperty(this, 'connection', {
                value,
                writable: true,
                enumerable: true,
                configurable: true
            });
        }
    });
}

function replayFirstEnqueue(directory: string, mode: 'control' | 'stall'): void {
    const signal = new Int32Array(new SharedArrayBuffer(4));
    const logger = console.info;
    let armed = true;
    // createConsoleRallarTimingSink captures this function by reference before any signaling.
    console.info = (...messages) => {
        logger(...messages);
        if (!armed || typeof messages[0] !== 'string') {
            return;
        }
        const triggerAtEpochMs = successfulEnqueueTime(messages[0]);
        if (triggerAtEpochMs === undefined) {
            return;
        }
        armed = false;
        const observedAtEpochMs = Date.now();
        console.info = logger;
        const startedAtEpochMs = Date.now();
        const lag = startedAtEpochMs - triggerAtEpochMs;
        const status = lag < 0 || lag > 100 ? 'late-trigger' : 'completed';
        const start = performance.now();
        if (status === 'completed') {
            Atomics.wait(signal, 0, 0, mode === 'stall' ? 1000 : 0);
        }
        const heldMs = status === 'completed' ? performance.now() - start : 0;
        const finishedAtEpochMs = Date.now();
        const report = {
            mode,
            status,
            triggerAtEpochMs,
            observedAtEpochMs,
            startedAtEpochMs,
            finishedAtEpochMs,
            heldMs
        };
        writeFileSync(join(directory, 'rtc-scheduling-delay.json'), JSON.stringify(report), {
            flag: 'wx',
            mode: 0o600
        });
    };
}
