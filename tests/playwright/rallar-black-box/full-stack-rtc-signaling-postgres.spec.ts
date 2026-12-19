import { expect, test } from '@playwright/test';
import type { ChildProcess } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';

import {
    readFullStackApiBaseUrl,
    readFullStackSpaBaseUrl
} from '../../../apps/rallar-black-box/playwright-full-stack-api-server.ts';
import { readFullStackControlBaseUrl } from '../../../apps/rallar-black-box/playwright-full-stack-control-server.ts';
import { readCloseEvidence } from '../../../apps/rallar-black-box/scripts/headless-worker-close.ts';
import {
    readAnswerDelayMode,
    verifyAnswerDelay
} from '../../../apps/rallar-black-box/scripts/postgres-observation/answer-delay.ts';
import { readRetryReplayMode } from '../../../apps/rallar-black-box/scripts/postgres-observation/create-browser-claim-probe.ts';
import {
    agentsPerBrowser,
    verifyGroupReadReplay
} from '../../../apps/rallar-black-box/scripts/postgres-observation/delay-group-reads.ts';
import {
    FORMATION_PRESSURE_MS,
    formationLoadBounds,
    readFormationPressure
} from '../../../apps/rallar-black-box/scripts/postgres-observation/formation-pressure.ts';
import { HEARTBEAT_DELAY_MS } from '../../../apps/rallar-black-box/scripts/postgres-observation/heartbeat/heartbeat-delay.ts';
import { readLivenessCapture } from '../../../apps/rallar-black-box/scripts/postgres-observation/read-liveness-capture.ts';
import { measureClosingStalls } from '../../../apps/rallar-black-box/scripts/postgres-observation/replay-closing-stalls.ts';
import {
    readRtcDispatchFloors,
    RTC_DISPATCH_GAPS_MS
} from '../../../apps/rallar-black-box/scripts/postgres-observation/observe-rtc-dispatch.ts';
import { readReservationMode } from '../../../apps/rallar-black-box/scripts/postgres-observation/rtc-pool-reservation.ts';
import { startPostgresWaitSampling } from '../../../apps/rallar-black-box/scripts/postgres-observation/start-postgres-wait-sampling.ts';
import { successfulEnqueueTime } from '../../../apps/rallar-black-box/scripts/postgres-observation/successful-enqueue-time.ts';
import { readRestartC } from '../../../apps/rallar-black-box/scripts/postgres-observation/topology-health/renewal-hold.ts';
import { toSafeApiTimingRecord } from '../../../apps/rallar-black-box/scripts/to-safe-api-timing-record.ts';
import { writeDistributedRunArtifactAnalysis } from '../../../apps/rallar-black-box/scripts/write-distributed-run-artifact-analysis.ts';
import { computeRtcPoolPressure } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-pool-pressure.ts';
import type { RtcSignalingTrace } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-signaling-trace.ts';
import { computeRtcTeardownReport } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/compute-rtc-teardown-report.ts';
import { computeFormationPressure } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-formation-pressure.ts';
import { computeHeartbeatCompletions } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-heartbeat-completions.ts';
import { computeHeartbeatWaits } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-heartbeat-waits.ts';
import { computePublisherPool } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-publisher-pool.ts';
import { computePublisherReplay } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-publisher-replay.ts';
import { computeRetryFleet } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-retry-fleet.ts';
import {
    computeSocketClosures,
    type BrowserSocketSnapshot
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-socket-closures.ts';
import { computeTopologyHealth } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/compute-topology-health.ts';
import { computeRtcTransactions } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/transactions/compute-rtc-transactions.ts';
import { AL_VOLATILE_STORE_EVICTION_INTERVAL_MS } from '../../../packages/shared/alm/ALStoreRetention.ts';
import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';

import { computeAllLocalAlmObservationDeadlines } from './compute-all-local-alm-observation-deadlines.ts';
import { stopWorkersWithRtcConfirmation } from './confirm-rtc-teardown.ts';
import { createSignalingExperiment } from './create-signaling-experiment.ts';
import {
    createOwnedHeadlessWorkerCredentials,
    startOwnedHeadlessWorker,
    stopOwnedHeadlessWorker,
    waitForOwnedWorkerAgents,
    type OwnedHeadlessWorkerLaunch
} from './owned-headless-worker.ts';
import { readJournal, readReplacement, readRtcResultCoverage } from './read-rtc-evidence.ts';
import { readNativeDistributedRun, runOwnedWorkerManifest } from './run-owned-worker-manifest.ts';
import { startRtcIntervention } from './start-rtc-intervention.ts';

const schedule = process.env.RALLAR_BLACK_BOX_SIGNALING_SCHEDULE;
test.skip(!schedule, 'Opt in to the isolated PostgreSQL signaling experiment.');
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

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

test('measures 75-agent signaling across three API replicas sharing PostgreSQL', async () => {
    const storage = process.env.RALLAR_BLACK_BOX_STORAGE_DIR;
    if (!storage || !schedule) {
        throw new Error('Missing recorder directory');
    }
    const apiUrls = [
        readFullStackApiBaseUrl(),
        readFullStackApiBaseUrl({ VITE_RALLAR_API_BASE_URL: process.env.VITE_RALLAR_API_BASE_URL_B }),
        readFullStackApiBaseUrl({ VITE_RALLAR_API_BASE_URL: process.env.VITE_RALLAR_API_BASE_URL_C })
    ];
    const variant = process.env.RALLAR_BLACK_BOX_SIGNALING_VARIANT ?? 'coordinated';
    const dispatchFloors = apiUrls.map((url) => readRtcDispatchFloors(process.env, url));
    const reservation = readReservationMode(process.env);
    const reserve = reservation === 'generation';
    const restart = readRestartC(process.env);
    const capture = readLivenessCapture(process.env);
    const formation = readFormationPressure(process.env);
    const answerDelay = readAnswerDelayMode();
    const replay = readRetryReplayMode(process.env);
    expect(new Set(apiUrls).size, 'Replica rotation requires three distinct API endpoints').toBe(3);
    const injectClosingFailure = process.env.RALLAR_BLACK_BOX_INJECT_CLOSING_FAILURE === '1';
    const { manifestPath, manifest, replicaByWorker } = createSignalingExperiment(
        schedule,
        variant,
        injectClosingFailure
    );
    const deadlines = computeAllLocalAlmObservationDeadlines(manifest);
    test.setTimeout(deadlines.testTimeoutMs);
    const signal = AbortSignal.timeout(deadlines.harnessTimeoutMs);
    const controlBaseUrl = readFullStackControlBaseUrl();
    const spaBaseUrl = readFullStackSpaBaseUrl();
    const credentials = createOwnedHeadlessWorkerCredentials(replicaByWorker.length * agentsPerBrowser);
    const evidenceDir = join(storage, 'close-evidence');
    await mkdir(evidenceDir, { mode: 0o700 });
    const expectedAgents = credentials.map((user) => user.username);
    const launches: OwnedHeadlessWorkerLaunch[] = replicaByWorker.map(
        (replica, index) => ({
            services: { apiBaseUrl: apiUrls[replica], spaBaseUrl, controlBaseUrl },
            manifest,
            closeEvidenceDirectory: evidenceDir,
            credentials: credentials.slice(index * agentsPerBrowser, (index + 1) * agentsPerBrowser),
            registeredShardStart: index * agentsPerBrowser + 1,
            idleExitMs: deadlines.harnessTimeoutMs
        })
    );
    const replicaByAgent = Object.fromEntries(
        launches.flatMap(({ credentials, services }) =>
            credentials.map(({ username }) => [username, apiUrls.indexOf(services.apiBaseUrl)])
        )
    );
    await writeFile(join(storage, 'rtc-placement.json'), JSON.stringify({ variant, schedule, replicaByAgent }), {
        mode: 0o600,
        flag: 'wx'
    });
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
        const timingPaths = apiUrls.map((url) => join(storage, 'api-' + new URL(url).port, 'api-setup-timing.jsonl'));
        const intervention = await startRtcIntervention({
            runId: manifest.controlRunId,
            storage,
            timingPath: timingPaths[0],
            expectedAgents,
            signal
        });
        const sampler = await startPostgresWaitSampling(storage).catch(async (error) => {
            await intervention.stop();
            throw error;
        });
        let observations: PromiseSettledResult<void>[] = [];
        const result = await runOwnedWorkerManifest({
            controlBaseUrl,
            manifestPath,
            manifestText: JSON.stringify(manifest),
            artifactDir,
            rtcCaptureMode: 'native',
            terminalTimeoutMs: deadlines.terminalTimeoutMs,
            signal,
            async prepareEvidenceExport() {
                await stopWorkersWithRtcConfirmation({
                    journal: join(storage, 'runs', manifest.controlRunId, 'events.jsonl'),
                    evidenceDir,
                    runId: manifest.controlRunId,
                    expectedAgents,
                    requireRelease: variant !== 'immediate',
                    signal
                }, stopWorkers);
            }
        }).finally(async () => {
            // Keep the fleet evidence even when the intervention missed its trigger or lock deadline.
            observations = await Promise.allSettled([intervention.stop(), sampler.stop()]);
        });
        // Let the volatile store report pre-claim expirations after browser teardown.
        await wait(AL_VOLATILE_STORE_EVICTION_INTERVAL_MS, undefined, { signal });
        const apiJournal = join(storage, 'api-journal.log');
        const timings = await Promise.all(
            timingPaths.map((path) => readFile(path, 'utf8'))
        );
        await writeFile(apiJournal, timings.join('\n'), { mode: 0o600 });
        const analysis = await writeDistributedRunArtifactAnalysis({
            artifactDir,
            outDir: join(storage, 'analysis'),
            generatedAtEpochMs: Date.now(),
            browserClaimsDir: storage,
            apiJournal
        });
        expect(analysis.right?.variant).toBe('distributed-run');
        const teardown = await computeRtcTeardownReport({
            lines: createInterface({ input: createReadStream(join(artifactDir, 'events.jsonl')), crlfDelay: Infinity }),
            apiTimings: timings.flatMap((journal) => journal.split('\n')),
            runId: manifest.controlRunId,
            expectedAgents: credentials.length
        });
        await writeFile(join(storage, 'analysis', 'rtc-teardown.json'), JSON.stringify(teardown, null, 2), {
            mode: 0o600
        });
        const pools = await Promise.all(apiUrls.map(async (url) => {
            const path = join(storage, 'api-' + new URL(url).port, 'pool.jsonl');
            return readJournal(path);
        }));
        const trace: RtcSignalingTrace = JSON.parse(
            await readFile(join(storage, 'analysis', 'rtc-signaling.json'), 'utf8')
        );
        const publishers = computePublisherReplay(trace);
        await writeFile(join(storage, 'analysis', 'rtc-publisher.json'), JSON.stringify(publishers, null, 2), {
            mode: 0o600
        });
        const transactions = computeRtcTransactions({
            pools,
            replicaByAgent,
            negotiations: trace.negotiations,
            samples: await readJournal(join(storage, 'postgres-waits.jsonl'))
        });
        await writeFile(join(storage, 'analysis', 'rtc-transactions.json'), JSON.stringify(transactions, null, 2), {
            mode: 0o600
        });
        const records = timings.map((journal) =>
            journal.split('\n').map(toSafeApiTimingRecord).filter((row) => row !== undefined)
        );
        const pressure = pools.map((pool, index) => computeRtcPoolPressure(records[index], pool));
        await writeFile(join(storage, 'analysis', 'rtc-pool.json'), JSON.stringify(pressure, null, 2), { mode: 0o600 });
        const publisherPools = computePublisherPool({
            trace,
            records,
            pressure,
            pools,
            firstCleanupAtEpochMs: teardown.firstCleanupAtEpochMs
        });
        await writeFile(join(storage, 'analysis', 'rtc-publisher-pool.json'), JSON.stringify(publisherPools, null, 2), {
            mode: 0o600
        });
        const journals = new Set(await readdir(storage));
        if (capture || formation) {
            const markerFile = 'formation-pressure-start.json';
            const marker: ApiJsonValue = journals.has(markerFile)
                ? JSON.parse(await readFile(join(storage, markerFile), 'utf8'))
                : null;
            const replicas = await Promise.all(apiUrls.map(async (url, index) => {
                const directory = join(storage, 'api-' + new URL(url).port);
                const formationPressure = [];
                const modes = !formation
                    ? []
                    : formation === 'delay' || formation === 'load'
                    ? [formation]
                    : ['delay', 'load'] as const;
                let pressureStartedAtEpochMs: number | null = null;
                for (const mode of modes) {
                    const journal = modes.length === 2 && mode === 'load'
                        ? 'formation-load.jsonl'
                        : 'formation-pressure.jsonl';
                    const report = computeFormationPressure({
                        marker,
                        events: await readJournal(join(directory, journal)),
                        firstCleanupAtEpochMs: teardown.firstCleanupAtEpochMs,
                        timings: records[index],
                        pool: pools[index],
                        treatment: mode === 'delay'
                            ? { mode, delayMs: FORMATION_PRESSURE_MS }
                            : { mode, ...formationLoadBounds(formation) }
                    });
                    formationPressure.push(report);
                    if (report.firstStartAtEpochMs !== null) {
                        pressureStartedAtEpochMs = Math.min(
                            pressureStartedAtEpochMs ?? Infinity,
                            report.firstStartAtEpochMs
                        );
                    }
                }
                const pressureEvidence = {
                    stalls:
                        formation === 'stalls' && index === 2 && existsSync(join(directory, 'formation-stalls.jsonl'))
                            ? measureClosingStalls(
                                await readJournal(join(directory, 'formation-stalls.jsonl')),
                                pressureStartedAtEpochMs,
                                teardown.firstCleanupAtEpochMs
                            )
                            : null,
                    formationPressure
                };
                if (!capture) {
                    return pressureEvidence;
                }
                const agents = expectedAgents.filter((agent) => replicaByAgent[agent] === index);
                const browsers = await Promise.all(agents.map(async (agent): Promise<BrowserSocketSnapshot[]> => {
                    const file = 'browser-ws-' + agent + '.json';
                    return journals.has(file) ? JSON.parse(await readFile(join(storage, file), 'utf8')) : [];
                }));
                const server = await readJournal(join(directory, 'socket.jsonl'));
                const firstCleanupAtEpochMs = teardown.firstCleanupAtEpochMs;
                const holdFile = join(directory, 'renewal-hold.json');
                const health = computeTopologyHealth({
                    events: await readJournal(join(directory, 'topology-health.jsonl')),
                    timings: records[index],
                    pool: pools[index],
                    firstCleanupAtEpochMs,
                    hold: existsSync(holdFile) ? JSON.parse(await readFile(holdFile, 'utf8')) : null
                });
                const replacement = restart && index === 2
                    ? await readReplacement({
                        directory: join(storage, 'restart', 'api-' + new URL(url).port),
                        runId: manifest.controlRunId,
                        events: join(artifactDir, 'events.jsonl'),
                        firstCleanupAtEpochMs,
                        shutdownAtEpochMs: health?.shutdown?.atEpochMs ?? null,
                        agents,
                        browsers
                    })
                    : null;
                const heartbeats = computeHeartbeatWaits({
                    events: await readJournal(join(directory, 'heartbeat.jsonl')),
                    pressureStartedAtEpochMs,
                    firstCleanupAtEpochMs: teardown.firstCleanupAtEpochMs
                });
                return {
                    ...pressureEvidence,
                    health,
                    replacement,
                    expected: agents.length,
                    heartbeats,
                    completions: computeHeartbeatCompletions({
                        heartbeats,
                        pressureStartedAtEpochMs,
                        replicaIndex: index,
                        records,
                        firstCleanupAtEpochMs: teardown.firstCleanupAtEpochMs
                    }),
                    evidence: computeSocketClosures({
                        pressureStartedAtEpochMs,
                        browsers,
                        server,
                        timings: records[index],
                        firstCleanupAtEpochMs: teardown.firstCleanupAtEpochMs
                    })
                };
            }));
            await writeFile(
                join(storage, 'analysis', capture ? 'rtc-sockets.json' : 'rtc-formation.json'),
                JSON.stringify(replicas, null, 2),
                {
                    mode: 0o600
                }
            );
            if (formation === 'stalls') {
                expect.soft(replicas[2].stalls, 'Missing complete replica C stall replay').not.toBeNull();
            }
            const heartbeatMode = process.env.RALLAR_BLACK_BOX_HEARTBEAT_DELAY;
            for (const [index, replica] of replicas.entries()) {
                const { formationPressure } = replica;
                for (const observation of formationPressure) {
                    if ((formation === 'sustained' || formation === 'stalls') && observation.mode === 'load') {
                        expect.soft(
                            observation.lastReleaseAfterFirstStartMs,
                            'Closing reads must span the prior disconnect window'
                        ).toBeGreaterThanOrEqual(25011);
                    }
                    expect.soft(observation.failed, 'Failed formation reads').toBe(0);
                    expect.soft(observation.verified, 'No complete closing formation exposure before cleanup')
                        .toBeGreaterThan(0);
                }
                if (!('heartbeats' in replica)) {
                    continue;
                }
                const { expected, evidence, heartbeats, health, replacement } = replica;
                expect.soft(health?.registered, 'Missing original stream registration').toBe(true);
                const renewals = health?.renewals.filter((row) => row.outcome === 'renewed') ?? [];
                expect.soft(renewals.length, 'No completed natural renewal').toBeGreaterThan(0);
                expect.soft(
                    renewals.filter((row) =>
                        row.driver?.reserved !== (reservation === 'renewal') || row.driver.poolMax === null ||
                        row.intervalDeltaMs === null || row.deadlineMarginMs === null
                    ),
                    'Missing renewal timing, pool limit or requested routing'
                ).toEqual([]);
                if (restart && index === 2) {
                    expect.soft(health?.shutdown?.reason).toBe('lease-deadline');
                    expect.soft(health?.shutdown?.heldMs).toBeGreaterThan(0);
                    expect.soft(evidence?.serverCloses.filter((row) => row.requested && row.code === 1012))
                        .toHaveLength(expected);
                    expect.soft(replacement?.registered).toBe(true);
                    expect.soft(replacement?.shutdown, 'Replacement topology health failed before cleanup').toBeNull();
                    expect.soft(replacement?.opens).toBeGreaterThanOrEqual(expected);
                    expect.soft(replacement?.recovery?.recovered, 'Missing post-restart traffic or delivery').toBe(
                        expected
                    );
                }
                else if (restart) {
                    expect.soft(health?.shutdown).toBeNull();
                    expect.soft(evidence?.serverCloses).toHaveLength(0);
                }
                if (formation) {
                    expect.soft(heartbeats?.all.started, 'Missing heartbeat evidence').toBeGreaterThan(0);
                }
                const holds = heartbeats?.requests.filter((request) => request.hold !== null) ?? [];
                if (heartbeatMode && index === 2) {
                    const offset = heartbeatMode === 'early' ? 0 : 24000;
                    expect.soft(heartbeats?.all.holds.released, 'Missing heartbeat delay exposure').toBe(15);
                    expect.soft(heartbeats?.all.holds.censored).toBe(0);
                    for (const request of holds) {
                        expect.soft(request.startAfterPressureMs).toBeGreaterThanOrEqual(offset);
                        expect.soft(request.startAfterPressureMs).toBeLessThan(offset + 4000);
                        expect.soft(request.phases.find((phase) => phase.operation === 'before-handler')?.durationMs)
                            .toBeGreaterThanOrEqual(HEARTBEAT_DELAY_MS - 2);
                    }
                }
                else {
                    expect.soft(holds).toHaveLength(0);
                }
                expect.soft(evidence?.observedAgents, 'Missing browser socket observations').toBe(expected);
                expect.soft(evidence?.serverOpens, 'Missing API socket observations').toBeGreaterThanOrEqual(expected);
            }
        }
        if (replay) {
            const observations = new Map<string, string>();
            for (const agent of expectedAgents) {
                const file = 'retry-' + agent + '.json';
                if (journals.has(file)) {
                    observations.set(agent, await readFile(join(storage, file), 'utf8'));
                }
            }
            const report = computeRetryFleet(trace, observations, replay);
            await writeFile(join(storage, 'analysis', 'rtc-retry.json'), JSON.stringify(report, null, 2), {
                mode: 0o600
            });
            expect(observations.size, 'Missing retry observations').toBe(expectedAgents.length);
            for (const arm of 'arms' in report ? report.arms : [report]) {
                expect(arm.invalidJournals, 'Invalid retry observations for ' + arm.mode).toBe(0);
                expect(arm.verified, 'Missing verified retry exposure for ' + arm.mode).toBeGreaterThan(0);
            }
        }
        expect(expectedAgents.filter((id) => !journals.has('browser-claims-' + id + '.jsonl'))).toEqual([]);
        const selected = trace.answerReceivers.filter((row) => row.inbound?.claim?.firstSelectorDelayAtEpochMs != null);
        expect(selected.length, 'Unexpected number of selected answers').toBe(answerDelay ? 1 : 0);
        if (answerDelay) {
            const negotiation = trace.negotiations[selected[0].negotiationIndex];
            if (!negotiation.offerer) {
                throw new Error('Missing selected answer receiver');
            }
            await verifyAnswerDelay(storage, answerDelay, negotiation.offerer);
        }
        const delayMode = process.env.RALLAR_BLACK_BOX_SCHEDULING_DELAY;
        if (delayMode === 'dispatch-control' || delayMode === 'sustained') {
            expect(
                trace.answerReceivers.some((row) =>
                    row.receiverCreatedAtEpochMs !== null && row.receiverAdmittedAtEpochMs !== null
                ),
                'Missing receiver lifetime and ALM admission'
            ).toBe(true);
            expect(
                trace.answerReceivers.some((row) =>
                    row.inbound?.claim?.stage === 'claimed' && row.inbound.claim.firstVisitAtEpochMs !== null
                ),
                'Missing browser selector and claim evidence'
            ).toBe(true);
            if (process.env.RALLAR_BLACK_BOX_GROUP_READ_REPLAY === '1') {
                await verifyGroupReadReplay(storage, expectedAgents);
            }
            for (const [index, replica] of publisherPools.entries()) {
                const enabled = index === 0 || delayMode === 'dispatch-control';
                const dequeues = records[index].filter((row) =>
                    row.component === 'rtc-signaling-queue' && row.operation === 'dequeued'
                );
                expect(replica.dispatches).toBe(enabled ? dequeues.length : 0);
                if (!enabled) {
                    expect(
                        pools[index].some((row) =>
                            isApiJsonObject(row) && row.kind === 'query' &&
                            (row.assignmentMs != null || row.ahead != null || row.transactionPick != null)
                        )
                    ).toBe(false);
                    continue;
                }
                expect(replica.publisher, 'No unique publisher for replica ' + index).not.toBeNull();
                const queue = trace.observedQueue.find((row) => row.publisher === replica.publisher);
                const rows = queue?.dispatches.toSorted((a, b) => a.ordinal - b.ordinal) ?? [];
                expect(rows.length).toBe(replica.dispatches);
                const floors = dispatchFloors[index];
                const minimum = index === 0 ? Math.max(RTC_DISPATCH_GAPS_MS.length, floors.length) : floors.length;
                expect(rows.length).toBeGreaterThanOrEqual(minimum);
                const { assignments } = pressure[index];
                expect(assignments.length, 'Missing assignment boundaries on replica ' + index).toBeGreaterThan(0);
                const waiting = assignments.filter((row) => row.waiting !== null);
                expect(waiting.every((row) => row.ahead !== null), 'Missing queue snapshot for waiting query').toBe(
                    true
                );
                const blocked = waiting.filter((row) => row.ahead?.head === 'transaction');
                if (index === 0 && !reserve) {
                    expect(blocked.length, 'No waits behind a transaction on A').toBeGreaterThan(0);
                }
                expect(blocked.every((row) => row.transactionPick !== null), 'Missing transaction eligibility').toBe(
                    true
                );
                if (delayMode === 'dispatch-control') {
                    const route = reserve ? 'localReserved' : 'localShared';
                    expect(
                        replica.beforeCleanup?.byRoute[route].assignments,
                        'Missing pre-cleanup generation assignments on replica ' + index
                    ).toBeGreaterThan(0);
                    expect(replica.reservedReads).toBe(reserve ? replica.generationReads : 0);
                }
                for (const [position, row] of rows.entries()) {
                    const target = floors[position] ?? 0;
                    expect(row.ordinal).toBe(position + 1);
                    expect(row.requestedMs).toBe(target);
                    if (target === 0) {
                        expect(row.heldMs).toBe(0);
                    }
                    expect(row.resumedAtEpochMs - row.startedAtEpochMs).toBeGreaterThanOrEqual(target - 2);
                }
            }
        }
        else if (delayMode !== undefined) {
            const trigger = timings[0].split('\n').map(successfulEnqueueTime).find((time) => time !== undefined);
            expect(trigger).toBeDefined();
            const reports = await Promise.all(apiUrls.map(async (url) => {
                const file = join(storage, 'api-' + new URL(url).port, 'rtc-scheduling-delay.json');
                return readFile(file, 'utf8').then((text) => JSON.parse(text), (error) => {
                    if (error.code === 'ENOENT') {
                        return null;
                    }
                    throw error;
                });
            }));
            expect(reports).toMatchObject([
                { mode: delayMode, status: 'completed', triggerAtEpochMs: trigger },
                null,
                null
            ]);
            if (delayMode === 'stall') {
                expect(reports[0].heldMs).toBeGreaterThanOrEqual(999);
            }
            else {
                expect(reports[0].heldMs).toBeLessThan(100);
            }
        }
        for (const observation of observations) {
            if (observation.status === 'rejected') {
                throw observation.reason;
            }
        }
        for (const replica of transactions.replicas) {
            expect(replica.invalidTransactions).toBe(0);
            expect(
                replica.owners.find((owner) => owner.owner === 'al-runtime')?.phases.measured,
                'Missing complete admission statement intervals'
            ).toBeGreaterThan(0);
            expect(
                replica.owners.some((owner) => owner.owner !== 'unknown' && Object.keys(owner.samples).length > 0),
                'Missing sampled PostgreSQL transaction with a known owner'
            ).toBe(true);
        }
        for (const replica of pressure) {
            expect(replica.overall.correlated).toBeGreaterThan(0);
            expect(replica.overall.eventLoopMaxLagMs.measured).toBeGreaterThan(0);
        }
        const evidence = await Promise.all(expectedAgents.map((id) => readCloseEvidence(evidenceDir, id)));
        expect(evidence.filter((row) => row.status !== 'acknowledged')).toEqual([]);
        expect(teardown.closedAgents).toBe(credentials.length);
        expect(teardown.malformedRows).toBe(0);
        expect(teardown.cleanupAgents).toBe(credentials.length);
        if (variant !== 'immediate') {
            expect(teardown.outcomesBeforeCloseAgents).toBe(credentials.length);
            expect(teardown.outcomesCollectedAgents).toBe(credentials.length);
            expect(teardown.cleanupBeforeOutcomeReleaseAgents).toBe(0);
        }
        const distributed = await readNativeDistributedRun(artifactDir);
        const results = createInterface({
            input: createReadStream(join(artifactDir, 'results.jsonl')),
            crlfDelay: Infinity
        });
        expect(await readRtcResultCoverage(results, distributed.commandLinks)).toEqual({ missing: 0, overflow: false });
        const { passedRecipes, failedRecipes } = distributed.rollup.summary;
        expect(passedRecipes + failedRecipes).toBe(credentials.length);
        expect(trace.observedQueue).toHaveLength(apiUrls.length);
        for (const queue of trace.observedQueue) {
            expect(queue.worker?.batches).toBeGreaterThan(0);
        }
        expect(trace.matchedServerRows).toBeGreaterThan(0);
        const nativeAttemptObserved = trace.negotiations.some(({ answerTiming }) =>
            answerTiming?.answerer?.startedAtEpochMs != null
        );
        expect(nativeAttemptObserved, 'Missing native answering peer evidence').toBe(true);
        const signals = Object.values(trace.summary);
        expect(signals.some((signal) => signal.localGenerationReads.attempts > 0)).toBe(true);
        for (const signal of signals) {
            expect(signal.socketSendMs.measured).toBe(signal.relayDurationMs.measured);
            const { attempts, byQueryCount } = signal.localGenerationReads;
            if (attempts > 0) {
                expect(byQueryCount).toEqual({ 1: attempts });
            }
        }
        expect(result.right, 'See the distributed run and trace for the recipe outcome').toBe(true);
        if (variant === 'immediate') {
            expect(teardown.layout.closingControl?.unknownReadinessAgents).toBe(0);
            expect(teardown.layout.closingControl?.allReceivedAfterFirstReleaseMs).not.toBeNull();
        }
        else {
            expect(teardown.checkpointConvergence).toBe('unchanged');
        }
        expect(teardown.layout.pairedSendAgents).toBe(credentials.length);
        expect(teardown.layout.changedLayoutAgents).toBe(0);
        expect(teardown.layout.openingReceiptAgents).toBe(credentials.length);
        expect(teardown.layout.openingPromotion).not.toBeNull();
        expect(teardown.layout.longestPromotionFreeMs).not.toBeNull();
        expect(teardown.layout.sent.pairedAgents).toBe(credentials.length);
    }
    finally {
        await stopWorkers();
    }
});
