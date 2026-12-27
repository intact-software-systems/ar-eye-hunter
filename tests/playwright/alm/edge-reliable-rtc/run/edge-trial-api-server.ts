import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { openSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import { EDGE_TRIAL_DATA_TOPIC_ID } from '../edge-trial-contract.ts';
import {
    createEdgeTrialApiEnvironment,
    type EdgeTrialApiEnvironmentInput
} from './create-edge-trial-api-environment.ts';

const API_START_TIMEOUT_MS = 60_000;
const ADDRESS_RATE_LIMIT = 2_000;

/** The kernel counts a process's CPU time in hundredths of a second. */
const CPU_TICK_MS = 10;

const OUTBOX_TOPICS = JSON.stringify([{ topicId: EDGE_TRIAL_DATA_TOPIC_ID, fanout: 'outbox' }]);

export interface EdgeTrialApiServer {
    /** Processor time the server has used since it started, over all its threads. */
    readCpuMs(): Promise<number>;
    stop(): Promise<void>;
}

/** A fresh in-memory API for one run, so no room, user or layout of an earlier run is left in it. */
export async function startEdgeTrialApiServer(
    input: Omit<EdgeTrialApiEnvironmentInput, 'addressRateLimit'> & {
        readonly logPath: string;
        /** Has the server write its own timing rows to the log. */
        readonly writesTiming: boolean;
        /** Has the server keep the copies of today's topic in its outbox; otherwise it sends them live only. */
        readonly keepsInOutbox: boolean;
    }
): Promise<EdgeTrialApiServer> {
    const listenBaseUrl = `http://localhost:${input.listenPort}`;
    if (await doesApiAnswer(listenBaseUrl)) {
        throw new Error(`Port ${input.listenPort} already has a server; a trial run needs a fresh API`);
    }
    const log = openSync(input.logPath, 'a');
    const api = spawn('bun', ['--no-env-file', 'run', 'apps/api-v1/src/main.ts'], {
        stdio: ['ignore', log, log],
        env: {
            ...process.env,
            ...createEdgeTrialApiEnvironment({ ...input, addressRateLimit: ADDRESS_RATE_LIMIT }),
            ...(input.keepsInOutbox ? { RALLAR_ROOM_SCOPED_WS_TOPICS_JSON: OUTBOX_TOPICS } : {}),
            ...(input.writesTiming ? { RALLAR_TIMING_LOGS: 'true' } : {})
        }
    });
    await waitUntilApiAnswers(api, listenBaseUrl);
    return {
        readCpuMs: async () => toProcessCpuMs(await readFile(`/proc/${api.pid}/stat`, 'utf8')),
        stop: async () => {
            if (api.exitCode === null) {
                const exited = once(api, 'exit');
                api.kill('SIGKILL');
                await exited;
            }
        }
    };
}

/** User and system time, the 14th and 15th field; the second, the name in brackets, may hold blanks. */
function toProcessCpuMs(stat: string): number {
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return (Number(fields[11]) + Number(fields[12])) * CPU_TICK_MS;
}

async function waitUntilApiAnswers(api: ChildProcess, baseUrl: string): Promise<void> {
    const deadlineAtMs = Date.now() + API_START_TIMEOUT_MS;
    while (Date.now() < deadlineAtMs && api.exitCode === null) {
        if (await doesApiAnswer(baseUrl)) {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    api.kill('SIGKILL');
    throw new Error(`The trial API did not answer at ${baseUrl}; exit code ${api.exitCode}`);
}

async function doesApiAnswer(baseUrl: string): Promise<boolean> {
    return await fetch(`${baseUrl}/api/config`).then((response) => response.ok, () => false);
}
