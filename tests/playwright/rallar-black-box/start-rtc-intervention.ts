import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readRestartC } from '../../../apps/rallar-black-box/scripts/postgres-observation/topology-health/renewal-hold.ts';

import { connectDisposablePostgres } from '../../../apps/rallar-black-box/scripts/postgres-observation/connect-disposable-postgres.ts';
import { readFormationPressure } from '../../../apps/rallar-black-box/scripts/postgres-observation/formation-pressure.ts';
import { RtcTeardownJournal } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/read-rtc-teardown-observations.ts';

import { readJournalLines } from './read-journal-lines.ts';

export interface RtcIntervention {
    stop(): Promise<void>;
}

interface Experiment {
    readonly runId: string;
    readonly storage: string;
    readonly expectedAgents?: readonly string[];
    readonly signal: AbortSignal;
}

export async function startRtcIntervention(input: Experiment): Promise<RtcIntervention> {
    const restart = readRestartC(process.env);
    if (restart && !input.expectedAgents?.length) {
        throw new Error('Restart requires the opening cohort');
    }
    const formation = readFormationPressure(process.env);
    if (!formation && !restart) {
        return { async stop() {} };
    }
    // Refuses a database that is not the experiment's own before anything is armed.
    const { sql } = await connectDisposablePostgres('rtc-intervention');
    await sql.end();
    const done = new AbortController();
    const signal = AbortSignal.any([input.signal, done.signal]);
    const running = Promise.allSettled([armAfterOpening({ ...input, signal }, restart)]);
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
