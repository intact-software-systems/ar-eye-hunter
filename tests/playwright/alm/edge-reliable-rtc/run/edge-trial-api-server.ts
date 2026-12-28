import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { openSync } from 'node:fs';

import {
    createEdgeTrialApiEnvironment,
    type EdgeTrialApiEnvironmentInput
} from './create-edge-trial-api-environment.ts';

const API_START_TIMEOUT_MS = 60_000;
const ADDRESS_RATE_LIMIT = 2_000;

export interface EdgeTrialApiServer {
    stop(): Promise<void>;
}

/** A fresh in-memory API for one run, so no room, user or layout of an earlier run is left in it. */
export async function startEdgeTrialApiServer(
    input: Omit<EdgeTrialApiEnvironmentInput, 'addressRateLimit'> & { readonly logPath: string; }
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
            ...createEdgeTrialApiEnvironment({ ...input, addressRateLimit: ADDRESS_RATE_LIMIT })
        }
    });
    await waitUntilApiAnswers(api, listenBaseUrl);
    return {
        stop: async () => {
            if (api.exitCode === null) {
                const exited = once(api, 'exit');
                api.kill('SIGKILL');
                await exited;
            }
        }
    };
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
