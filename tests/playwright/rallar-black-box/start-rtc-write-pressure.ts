import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import postgres, { type ISql, type Sql } from 'postgres';

import { decodeBrowserSample } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/decode-browser-sample.ts';
import { isApiJsonObject } from '../../../packages/shared/api/api-json-value.ts';

import { readControllerLines } from './confirm-rtc-teardown.ts';

export interface RtcWritePressure {
    stop(): Promise<void>;
}

interface Experiment {
    readonly storage: string;
    readonly runId: string;
    readonly signal: AbortSignal;
}

interface Treatment extends Experiment {
    readonly identity: string;
    readonly mode: 'control' | 'lock';
}

export async function startRtcWritePressure(input: Experiment): Promise<RtcWritePressure> {
    const mode = process.env.RALLAR_BLACK_BOX_WRITE_PRESSURE;
    if (mode === undefined) {
        return { async stop() {} };
    }
    if (mode !== 'control' && mode !== 'lock') {
        throw new Error('Unknown RTC write pressure mode');
    }
    const identity = process.env.RALLAR_BLACK_BOX_DISPOSABLE_SYSTEM_ID;
    if (!identity || !/^[1-9]\d*$/.test(identity)) {
        throw new Error('Disposable PostgreSQL identity required');
    }
    const sql = connectLocalPostgres();
    try {
        await verifyDisposable(sql, identity);
    }
    catch (error) {
        await sql.end();
        throw error;
    }
    const done = new AbortController();
    const signal = AbortSignal.any([input.signal, done.signal]);
    const running = Promise.allSettled([runWindow(sql, { ...input, signal, mode, identity }).finally(() => sql.end())]);
    return {
        async stop() {
            done.abort();
            const [result] = await running;
            if (result.status === 'rejected') {
                throw result.reason;
            }
        }
    };
}

function connectLocalPostgres(): Sql {
    const url = URL.parse(process.env.DATABASE_URL ?? '');
    if (
        !url || url.protocol !== 'postgresql:' && url.protocol !== 'postgres:' ||
        url.hostname !== '127.0.0.1' || !Number(url.port) || url.pathname !== '/postgres' || url.search || url.hash
    ) {
        throw new Error('RTC pressure requires an explicit loopback PostgreSQL port');
    }
    return postgres({
        host: '127.0.0.1',
        port: Number(url.port),
        database: 'postgres',
        user: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
        max: 1,
        connect_timeout: 3,
        connection: {
            application_name: 'rtc-write-pressure',
            lock_timeout: 500,
            statement_timeout: 3000,
            idle_in_transaction_session_timeout: 1000,
            transaction_timeout: 4500
        }
    });
}

async function verifyDisposable(sql: ISql, identity: string): Promise<void> {
    const [server] = await sql`
        select system_identifier::text as id, current_setting('server_version_num')::int / 10000 as major
        from pg_catalog.pg_control_system()
    `;
    if (server.id !== identity || server.major !== 17) {
        throw new Error('Disposable PostgreSQL 17 identity mismatch');
    }
}

async function runWindow(sql: Sql, input: Treatment): Promise<void> {
    const triggerAtEpochMs = await firstOffer(input);
    const observedAtEpochMs = Date.now();
    const { mode } = input;
    const window = await sql.begin(async (tx) => {
        // Re-check inside the locking transaction in case the driver reconnected while waiting.
        await verifyDisposable(tx, input.identity);
        input.signal.throwIfAborted();
        const requestedAtEpochMs = Date.now();
        const requested = performance.now();
        // Shared with queuebox writers. Plain readers remain admitted.
        if (mode === 'lock') {
            await tx`lock table public.resource_inbox in share mode`;
        }
        const acquired = performance.now();
        const acquiredAtEpochMs = Date.now();
        await tx`select pg_sleep(2)`;
        return {
            requestedAtEpochMs,
            acquiredAtEpochMs,
            beforeReleaseAtEpochMs: Date.now(),
            acquisitionMs: acquired - requested,
            heldMs: performance.now() - acquired
        };
    });
    const report = { mode, triggerAtEpochMs, observedAtEpochMs, ...window, releasedAtEpochMs: Date.now() };
    await writeFile(join(input.storage, 'rtc-write-pressure.json'), JSON.stringify(report), {
        flag: 'wx',
        mode: 0o600
    });
}

async function firstOffer({ storage, runId, signal }: Experiment): Promise<number> {
    const path = join(storage, 'runs', runId, 'events.jsonl');
    while (!existsSync(path)) {
        signal.throwIfAborted();
        await delay(40);
    }
    let lineNumber = 0;
    for await (const line of readControllerLines(path, signal)) {
        lineNumber++;
        if (!line.includes('rallar.browser.rtc.signaling_diagnostics')) {
            continue;
        }
        const value = JSON.parse(line);
        if (
            !isApiJsonObject(value) || value.replayed === true || !isApiJsonObject(value.value) ||
            value.value.replayed === true || !isApiJsonObject(value.value.payload) ||
            value.value.payload.replayed === true
        ) {
            continue;
        }
        const sample = decodeBrowserSample({ lineNumber, status: 'parsed', value }, runId);
        if (
            sample?.topic === 'rallar.browser.rtc.signaling_diagnostics' &&
            sample.data.kind === 'signal-transport' && sample.data.signalType === 'Offer' &&
            sample.data.disposition === 'submission'
        ) {
            return sample.atEpochMs;
        }
    }
    throw new Error('Pressure experiment ended before any live offer');
}
