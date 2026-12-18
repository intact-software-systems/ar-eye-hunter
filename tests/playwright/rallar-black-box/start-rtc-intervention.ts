import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import postgres, { type Sql } from 'postgres';
import { readRestartC } from '../../../apps/rallar-black-box/scripts/postgres-observation/topology-health/renewal-hold.ts';

import {
    connectDisposablePostgres,
    verifyDisposable
} from '../../../apps/rallar-black-box/scripts/postgres-observation/connect-disposable-postgres.ts';
import { readFormationPressure } from '../../../apps/rallar-black-box/scripts/postgres-observation/formation-pressure.ts';
import { successfulEnqueueTime } from '../../../apps/rallar-black-box/scripts/postgres-observation/successful-enqueue-time.ts';
import { RtcTeardownJournal } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/read-rtc-teardown-observations.ts';

import { readJournalLines } from './read-journal-lines.ts';

export interface RtcIntervention {
    stop(): Promise<void>;
}

interface Experiment {
    readonly runId: string;
    readonly storage: string;
    readonly expectedAgents?: readonly string[];
    readonly timingPath: string;
    readonly signal: AbortSignal;
}

interface Treatment extends Experiment {
    readonly identity: string;
    readonly mode: 'control' | 'lock';
}

export async function startRtcIntervention(input: Experiment): Promise<RtcIntervention> {
    const restart = readRestartC(process.env);
    if (restart && !input.expectedAgents?.length) {
        throw new Error('Restart requires the opening cohort');
    }
    const formation = readFormationPressure(process.env);
    const mode = process.env.RALLAR_BLACK_BOX_WRITE_PRESSURE;
    const replay = process.env.RALLAR_BLACK_BOX_GROUP_READ_REPLAY;
    if (
        replay !== undefined && (replay !== '1' || mode !== undefined ||
            process.env.RALLAR_BLACK_BOX_SCHEDULING_DELAY !== 'dispatch-control')
    ) {
        throw new Error('Group read replay requires dispatch-control without write pressure');
    }
    if (mode === undefined && !replay && !formation && !restart) {
        return { async stop() {} };
    }
    if (mode !== undefined && mode !== 'control' && mode !== 'lock') {
        throw new Error('Unknown RTC write pressure mode');
    }
    const { sql, identity } = await connectDisposablePostgres('rtc-write-pressure');
    const done = new AbortController();
    const signal = AbortSignal.any([input.signal, done.signal]);
    const experiment = formation || restart ? armAfterOpening({ ...input, signal }, restart) : mode === undefined
        ? firstEnqueue({ ...input, signal }).then((at) =>
            writeFile(join(input.storage, 'group-replay-start'), String(at), { flag: 'wx', mode: 0o600 })
        )
        : runWindow(sql, { ...input, signal, mode, identity });
    const running = Promise.allSettled([experiment.finally(() => sql.end())]);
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

async function runWindow(sql: Sql, input: Treatment): Promise<void> {
    const triggerAtEpochMs = await firstEnqueue(input);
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
            try {
                await tx`lock table public.resource_inbox in share mode`;
            }
            catch (error) {
                if (!(error instanceof postgres.PostgresError) || error.code !== '55P03') {
                    throw error;
                }
                const failedAtEpochMs = Date.now();
                const waitMs = performance.now() - requested;
                await tx.rollback();
                return {
                    status: 'lock-timeout' as const,
                    sqlState: error.code,
                    requestedAtEpochMs,
                    failedAtEpochMs,
                    waitMs
                };
            }
        }
        const acquired = performance.now();
        const acquiredAtEpochMs = Date.now();
        await tx`select pg_sleep(2)`;
        return {
            status: 'completed' as const,
            requestedAtEpochMs,
            acquiredAtEpochMs,
            beforeReleaseAtEpochMs: Date.now(),
            acquisitionMs: acquired - requested,
            heldMs: performance.now() - acquired
        };
    });
    const timing = window.status === 'completed' ? { ...window, releasedAtEpochMs: Date.now() } : window;
    const report = { mode, triggerAtEpochMs, observedAtEpochMs, ...timing };
    await writeFile(join(input.storage, 'rtc-write-pressure.json'), JSON.stringify(report), {
        flag: 'wx',
        mode: 0o600
    });
    if (window.status === 'lock-timeout') {
        throw Object.assign(new Error('RTC write pressure lock deadline missed'), { code: window.sqlState });
    }
}

async function firstEnqueue({ timingPath, signal }: Experiment): Promise<number> {
    while (!existsSync(timingPath)) {
        signal.throwIfAborted();
        await delay(40);
    }
    for await (const line of readJournalLines(timingPath, signal)) {
        const at = successfulEnqueueTime(line);
        if (at !== undefined) {
            return at;
        }
    }
    throw new Error('Pressure experiment ended before a successful signaling enqueue');
}

export function openingReceiptAt(line: string, runId: string, remaining?: Set<string>): number | undefined {
    if (!line.includes('black-box.convergence.opening')) {
        return;
    }
    const journal = new RtcTeardownJournal(runId);
    const agent = journal.record(line);
    if (agent && journal.agents.get(agent)?.openingReceipt) {
        if (remaining && (!remaining.delete(agent) || remaining.size)) {
            return;
        }
        return JSON.parse(line).atEpochMs;
    }
}

async function armAfterOpening(
    { storage, runId, signal, expectedAgents }: Experiment,
    restart: boolean
): Promise<void> {
    const remaining = restart ? new Set(expectedAgents) : undefined;
    const path = join(storage, 'runs', runId, 'events.jsonl');
    while (!existsSync(path)) {
        if (signal.aborted) {
            return;
        }
        await delay(40);
    }
    for await (const line of readJournalLines(path, signal)) {
        const openingAtEpochMs = openingReceiptAt(line, runId, remaining);
        if (openingAtEpochMs !== undefined) {
            await writeFile(
                join(storage, restart ? 'opening-complete.json' : 'formation-pressure-start.json'),
                JSON.stringify({ openingAtEpochMs, armedAtEpochMs: Date.now() }),
                { flag: 'wx', mode: 0o600 }
            );
            return;
        }
    }
}
