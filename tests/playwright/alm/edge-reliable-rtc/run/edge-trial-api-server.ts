import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { openSync } from 'node:fs';

import { createFullStackApiProfileEnvironment } from '../../../../../apps/rallar-black-box/playwright-full-stack-api-server.ts';

const API_START_TIMEOUT_MS = 60_000;
const HIGH_AUTH_LIMIT = '2000';

export interface EdgeTrialApiServer {
    stop(): Promise<void>;
}

/** A fresh in-memory API for one run, so no room, user or layout of an earlier run is left in it. */
export async function startEdgeTrialApiServer(input: {
    readonly listenPort: number;
    /** What the API names as its own address: that of the relay in front of it when the run has one. */
    readonly advertisedBaseUrl: string;
    readonly pageOrigin: string;
    readonly logPath: string;
    /** The room size from which the server plans a mesh and no longer a tree; its own default is 16. */
    readonly meshMinSize: number;
    readonly degreeLimit: number;
}): Promise<EdgeTrialApiServer> {
    const listenBaseUrl = `http://localhost:${input.listenPort}`;
    if (await doesApiAnswer(listenBaseUrl)) {
        throw new Error(`Port ${input.listenPort} already has a server; a trial run needs a fresh API`);
    }
    const log = openSync(input.logPath, 'a');
    const api = spawn('bun', ['--no-env-file', 'run', 'apps/api-v1/src/main.ts'], {
        stdio: ['ignore', log, log],
        env: {
            ...process.env,
            ...createFullStackApiProfileEnvironment(),
            RALLAR_REGISTRATION_IP_RATE_LIMIT: HIGH_AUTH_LIMIT,
            RALLAR_LOGIN_IP_RATE_LIMIT: HIGH_AUTH_LIMIT,
            RALLAR_ICE_RATE_LIMIT_REQUESTS: HIGH_AUTH_LIMIT,
            RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT: String(input.degreeLimit),
            RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE: String(input.meshMinSize),
            RALLAR_API_BASE_URL: input.advertisedBaseUrl,
            RALLAR_WS_BASE_URL: input.advertisedBaseUrl.replace('http', 'ws'),
            CORS_ORIGINS: input.pageOrigin,
            PORT: String(input.listenPort)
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
