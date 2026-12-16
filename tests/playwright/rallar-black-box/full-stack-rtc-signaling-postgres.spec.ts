import { expect, test } from '@playwright/test';
import type { ChildProcess } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import {
    readFullStackApiBaseUrl,
    readFullStackSpaBaseUrl
} from '../../../apps/rallar-black-box/playwright-full-stack-api-server.ts';
import { readFullStackControlBaseUrl } from '../../../apps/rallar-black-box/playwright-full-stack-control-server.ts';
import { writeDistributedRunArtifactAnalysis } from '../../../apps/rallar-black-box/scripts/write-distributed-run-artifact-analysis.ts';
import { decodeDistributedRunManifest } from '../../../packages/shared-test/rallar-bb-test/distributed-run-validation.ts';
import { AL_VOLATILE_STORE_EVICTION_INTERVAL_MS } from '../../../packages/shared/alm/ALStoreRetention.ts';
import { computeAllLocalAlmObservationDeadlines } from './compute-all-local-alm-observation-deadlines.ts';
import {
    createOwnedHeadlessWorkerCredentials,
    startOwnedHeadlessWorker,
    stopOwnedHeadlessWorker,
    waitForOwnedWorkerAgents,
    type OwnedHeadlessWorkerLaunch
} from './owned-headless-worker.ts';
import { readNativeDistributedRun, runOwnedWorkerManifest } from './run-owned-worker-manifest.ts';

const manifestPath = 'apps/rallar-black-box/manifests/hetzner/diagnostic/rtc-convergence-staggered-75-agent.json';
const agentsPerBrowser = 3;
const schedule = process.env.RALLAR_BLACK_BOX_SIGNALING_SCHEDULE;
test.skip(!schedule, 'Opt in to the isolated PostgreSQL signaling experiment.');
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

async function selectWorkload() {
    const source = await readFile(manifestPath, 'utf8');
    const decoded = decodeDistributedRunManifest(JSON.parse(source)).right;
    if (!decoded) {
        throw new Error('Invalid staggered convergence manifest');
    }
    if (schedule === 'authored') {
        return decoded;
    }
    // Repeat the authored login wave offsets after the common authentication barrier.
    // Use an absence wait on a signal that cannot be produced before this agent joins.
    const recipes = decoded.recipes.map((entry) => {
        if (!entry.recipe) {
            throw new Error('Expected an inline convergence recipe');
        }
        const commands = entry.recipe.commands;
        const delay = commands.find((command) => command.commandId === 'before-login');
        if (delay?.kind !== 'wait') {
            throw new Error('Expected authored login wave delay');
        }
        const release = commands.find((command) => command.commandId === 'authenticated');
        if (release?.kind !== 'barrier') {
            throw new Error('Missing authentication barrier');
        }
        const membersReady = { ...release, commandId: 'members-ready', barrierId: 'members-ready' };
        const membership = {
            ...delay,
            commandId: 'before-membership',
            match: { kind: 'diagnostic', topic: 'rallar.browser.rtc.lifecycle' }
        };
        return {
            ...entry,
            recipe: {
                ...entry.recipe,
                commands: commands.flatMap((command) =>
                    command.commandId === 'authenticated' && schedule === 'waves'
                        ? [command, membership]
                        : command.commandId === 'convergence-ensure-member'
                        ? [command, membersReady]
                        : [command]
                )
            }
        };
    });
    const workload = decodeDistributedRunManifest({ ...decoded, recipes }).right;
    if (!workload) {
        throw new Error('Invalid membership-wave recipe');
    }
    return workload;
}

async function registerShard(launch: OwnedHeadlessWorkerLaunch, signal: AbortSignal): Promise<void> {
    for (const user of launch.credentials) {
        const response = await fetch(
            launch.services.apiBaseUrl + '/api/auth/register/requests/register-' + user.username,
            {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(user),
                signal
            }
        );
        await response.body?.cancel();
        expect(response.status, 'Use an empty, migrated database for each schedule').toBe(201);
    }
}

test('measures the authored 75-agent signaling workload across three PostgreSQL replicas', async () => {
    const storage = process.env.RALLAR_BLACK_BOX_STORAGE_DIR;
    if (!storage) {
        throw new Error('Missing recorder directory');
    }
    const apiUrls = [
        readFullStackApiBaseUrl(),
        readFullStackApiBaseUrl({ VITE_RALLAR_API_BASE_URL: process.env.VITE_RALLAR_API_BASE_URL_B }),
        readFullStackApiBaseUrl({ VITE_RALLAR_API_BASE_URL: process.env.VITE_RALLAR_API_BASE_URL_C })
    ];
    const manifest = await selectWorkload();
    const deadlines = computeAllLocalAlmObservationDeadlines(manifest);
    test.setTimeout(deadlines.testTimeoutMs);
    const signal = AbortSignal.timeout(deadlines.harnessTimeoutMs);
    const controlBaseUrl = readFullStackControlBaseUrl();
    const spaBaseUrl = readFullStackSpaBaseUrl();
    const credentials = createOwnedHeadlessWorkerCredentials(75);
    const launches: OwnedHeadlessWorkerLaunch[] = Array.from(
        { length: credentials.length / agentsPerBrowser },
        (_, index) => ({
            services: { apiBaseUrl: apiUrls[index % apiUrls.length], spaBaseUrl, controlBaseUrl },
            manifest,
            credentials: credentials.slice(index * agentsPerBrowser, (index + 1) * agentsPerBrowser),
            registeredShardStart: index * agentsPerBrowser + 1,
            idleExitMs: deadlines.harnessTimeoutMs
        })
    );
    await Promise.all(launches.map((launch) => registerShard(launch, signal)));
    const workers: ChildProcess[] = [];
    async function stopWorkers() {
        const stopped = await Promise.all(workers.splice(0).map(stopOwnedHeadlessWorker));
        expect(stopped.every((result) => result === 'reaped')).toBe(true);
    }
    const artifactDir = join(storage, 'distributed');
    try {
        for (const launch of launches) {
            const worker = startOwnedHeadlessWorker(launch);
            workers.push(worker);
        }
        await waitForOwnedWorkerAgents(workers[0], { ...launches[0], credentials }, signal);
        const result = await runOwnedWorkerManifest({
            controlBaseUrl,
            manifestPath,
            manifestText: JSON.stringify(manifest),
            artifactDir,
            rtcCaptureMode: 'signaling',
            terminalTimeoutMs: deadlines.terminalTimeoutMs,
            signal,
            prepareEvidenceExport: stopWorkers
        });
        // Let the volatile store report pre-claim expirations after browser teardown.
        await wait(AL_VOLATILE_STORE_EVICTION_INTERVAL_MS, undefined, { signal });
        const apiJournal = join(storage, 'api-journal.log');
        const timings = await Promise.all(
            apiUrls.map((url) => readFile(join(storage, 'api-' + new URL(url).port, 'api-setup-timing.jsonl'), 'utf8'))
        );
        await writeFile(apiJournal, timings.join('\n'), { mode: 0o600 });
        const analysis = await writeDistributedRunArtifactAnalysis({
            artifactDir,
            outDir: join(storage, 'analysis'),
            generatedAtEpochMs: Date.now(),
            apiJournal
        });
        expect(analysis.right?.variant).toBe('distributed-run');
        const distributed = await readNativeDistributedRun(artifactDir);
        const { passedRecipes, failedRecipes } = distributed.rollup.summary;
        expect(passedRecipes + failedRecipes).toBe(credentials.length);
        const trace = JSON.parse(await readFile(join(storage, 'analysis', 'rtc-signaling.json'), 'utf8'));
        expect(trace.observedQueue).toHaveLength(apiUrls.length);
        expect(trace.matchedServerRows).toBeGreaterThan(0);
        expect(result.right, 'See the distributed run and trace for the recipe outcome').toBe(true);
    }
    finally {
        await stopWorkers();
    }
});
