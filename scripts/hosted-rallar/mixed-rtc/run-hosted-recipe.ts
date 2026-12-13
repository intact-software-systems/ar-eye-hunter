import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type {
    JsonComparisonObject,
    JsonValue
} from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import {
    computeFleetReceipts,
    type FleetReport
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts';
import {
    computeIceSummary,
    type IceRouteSummary
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-ice-summary.ts';
import type { MixedRoster } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import {
    computeMixedRtcReceipts,
    decodeObservation,
    type MixedRtcObservation,
    type MixedRtcReceipts
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';
import {
    mixedRtcRoomScope,
    validateMixedRtcRunId
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';
import { Either } from '../../../packages/shared/resilience/Either.ts';
import { TryWithPolicy } from '../../../packages/shared/resilience/try-with-policy.ts';

import { readSelectedPairs, type MixedRtcAgent } from './join-mixed-rtc-agent.ts';
import { readFleetEvents } from './read-fleet-events.ts';
import { MissingRecordedRows, readMixedRtcRows } from './read-mixed-rtc-rows.ts';

export interface HostedRecipeConfig {
    readonly roster: MixedRoster;
    readonly runId: string;
    readonly directory: string;
    readonly readToken: string;
    readonly host: string;
    readonly user: string;
    readonly signal: AbortSignal;
}

export interface HostedRecipeOutcome {
    readonly stage: 'readiness' | 'controller' | 'evidence' | 'delivery' | 'ice' | 'complete';
    readonly controllerSucceeded: boolean | undefined;
    readonly collectionFailure: CollectionFailure | undefined;
}

interface CollectionFailure {
    readonly step:
        | 'ice-write'
        | 'results-fetch'
        | 'results-decode'
        | 'events-fetch'
        | 'events-stream'
        | 'report-analysis'
        | 'receipts-write';
    readonly httpStatus: number | undefined;
}

interface FleetReceipts extends FleetReport {
    readonly routes: readonly IceRouteSummary[];
    readonly observations: readonly MixedRtcObservation[];
}

class WaitingForFleet extends Error {}

export async function runHostedRecipe(
    config: HostedRecipeConfig,
    agents: readonly MixedRtcAgent[]
): Promise<HostedRecipeOutcome> {
    const deadline = config.roster.cloudflare.length === 15 ? 240000 : 165000;
    const policy = TryWithPolicy.defaults().maxAttempts(180).maxElapsedMsecs(deadline).maxRetryIntervalMsecs(1500)
        .retryIf((error) => error instanceof WaitingForFleet && !config.signal.aborted);
    const ready = await policy.run(() => readFleetReadiness(config));
    if (!ready) {
        return { stage: 'readiness', controllerSucceeded: undefined, collectionFailure: undefined };
    }

    let controllerSucceeded: boolean;
    try {
        controllerSucceeded = await startController(config);
    }
    catch {
        return { stage: 'controller', controllerSucceeded: undefined, collectionFailure: undefined };
    }

    const samples = await readIceSamples(config, agents);
    if (!samples) {
        return { stage: 'evidence', controllerSucceeded, collectionFailure: undefined };
    }
    const collected = await collectReceipts(config, samples);
    return collected.fold<HostedRecipeOutcome>(
        (collectionFailure) => ({ stage: 'evidence', controllerSucceeded, collectionFailure }),
        (receipts) => ({
            stage: resolveRunStage(controllerSucceeded, receipts),
            controllerSucceeded,
            collectionFailure: undefined
        })
    );
}

async function readIceSamples(
    config: HostedRecipeConfig,
    agents: readonly MixedRtcAgent[]
): Promise<JsonComparisonObject[] | undefined> {
    const { signal, runId } = config;
    if (signal.aborted) {
        return undefined;
    }
    // Browser cleanup can release a pending page evaluation only after the run returns.
    const stopped = Promise.withResolvers<undefined>();
    const onAbort = () => stopped.resolve(undefined);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
        const pending = Promise.allSettled(agents.map((agent) => readSelectedPairs(agent, runId)));
        const readings = await Promise.race([pending, stopped.promise]);
        return readings?.flatMap((result) => result.status === 'fulfilled' ? result.value : []);
    }
    finally {
        signal.removeEventListener('abort', onAbort);
    }
}

async function collectReceipts(
    config: HostedRecipeConfig,
    samples: readonly JsonComparisonObject[]
): Promise<Either<CollectionFailure, MixedRtcReceipts | FleetReceipts>> {
    const { roster, runId, directory } = config;
    const pair = roster.github.length + roster.cloudflare.length === 2;
    let step: CollectionFailure['step'] = 'report-analysis';
    try {
        const observations = pair ? [] : samples.flatMap((sample) => decodeObservation(runId, sample, roster));
        const routes = computeIceSummary(observations);
        if (!pair) {
            step = 'ice-write';
            await writeFile(join(directory, 'ice.json'), JSON.stringify({ routes, observations }), { flag: 'wx' });
        }

        step = 'report-analysis';
        const results = await readEvidence(config, 'results');
        if (!results.right) {
            return Either.ofLeft(results.left!);
        }
        const rows = results.right;
        let receipts: MixedRtcReceipts | FleetReceipts;
        if (pair) {
            receipts = computeMixedRtcReceipts(runId, rows, samples);
        }
        else {
            const events = await readEvidence(config, 'events');
            if (!events.right) {
                return Either.ofLeft(events.left!);
            }
            receipts = { ...computeFleetReceipts({ runId, roster, rows, events: events.right }), observations, routes };
        }

        step = 'receipts-write';
        await writeFile(join(directory, 'receipts.json'), JSON.stringify(receipts), { flag: 'wx' });
        return Either.ofRight(receipts);
    }
    catch {
        return Either.ofLeft({ step, httpStatus: undefined });
    }
}

async function readEvidence(
    config: HostedRecipeConfig,
    source: 'results' | 'events'
): Promise<Either<CollectionFailure, JsonValue[]>> {
    let response: Response;
    const step = source === 'events' ? 'events-fetch' : 'results-fetch';
    try {
        response = await readControl(config, '/' + source + '.jsonl');
    }
    catch {
        return Either.ofLeft({ step, httpStatus: undefined });
    }
    const { status } = response;
    const httpStatus = Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined;
    try {
        const rows = source === 'events'
            ? await readFleetEvents(response, config.runId)
            : await readMixedRtcRows(response, 'results');
        return Either.ofRight(rows);
    }
    catch (error) {
        if (error instanceof MissingRecordedRows) {
            return Either.ofLeft({ step, httpStatus });
        }
        return Either.ofLeft({ step: source === 'events' ? 'events-stream' : 'results-decode', httpStatus });
    }
}

function resolveRunStage(
    controllerSucceeded: boolean,
    receipts: MixedRtcReceipts | FleetReceipts
): HostedRecipeOutcome['stage'] {
    if (!controllerSucceeded) {
        return 'controller';
    }
    if (!receipts.passed) {
        return 'delivery';
    }
    const measured = receipts.observations.some((sample) =>
        sample.route !== 'unknown' && sample.iceRttMs !== undefined
    );
    return measured ? 'complete' : 'ice';
}

export function computeMixedRosterState(
    runId: string,
    snapshot: JsonComparisonObject,
    roster: MixedRoster
): 'ready' | 'waiting' | 'invalid' {
    if (!snapshot || snapshot.runId !== runId || !Array.isArray(snapshot.agents)) {
        return 'invalid';
    }
    const expected = new Map<string, string>([
        ...roster.github.map((id) => [id, 'github-actions'] as const),
        ...roster.cloudflare.map((id) => [id, 'cloudflare'] as const)
    ]);
    let connected = 0;
    for (const agent of snapshot.agents) {
        const provider = expected.get(agent?.agentId);
        if (!provider || agent.runId !== runId) {
            return 'invalid';
        }
        expected.delete(agent.agentId);
        if (agent.connected !== true || !agent.identity) {
            continue;
        }
        const identity = agent.identity;
        if (
            identity.groupId !== runId || identity.applicationId !== mixedRtcRoomScope.applicationId ||
            identity.workspaceId !== mixedRtcRoomScope.workspaceId ||
            identity.provider !== provider
        ) {
            return 'invalid';
        }
        connected++;
    }
    return connected === roster.github.length + roster.cloudflare.length ? 'ready' : 'waiting';
}

async function readFleetReadiness(config: HostedRecipeConfig): Promise<boolean> {
    const response = await readControl(config, '');
    if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        if (response.status === 404) {
            throw new WaitingForFleet();
        }
        return false;
    }
    const state = computeMixedRosterState(config.runId, await response.json(), config.roster);
    if (state === 'waiting') {
        throw new WaitingForFleet();
    }
    return state === 'ready';
}

function readControl(config: HostedRecipeConfig, suffix: string): Promise<Response> {
    return fetch('https://control.rallar.intactss.com/runs/' + config.runId + suffix, {
        headers: { authorization: 'Bearer ' + config.readToken },
        redirect: 'error',
        signal: AbortSignal.any([config.signal, AbortSignal.timeout(suffix ? 90000 : 15000)])
    });
}

async function startController(config: HostedRecipeConfig): Promise<boolean> {
    const { runId, signal } = config;
    if (validateMixedRtcRunId(runId).length) {
        return false;
    }
    const manifest = await readFile(join(config.directory, 'manifest.json'));
    const command = [
        'set -eu',
        'umask 077',
        'cd /opt/rallar/ar-eye-hunter',
        'dir=$(mktemp -d /tmp/mixed-rtc.XXXXXXXX)',
        'cat > "$dir/input.json"',
        'export RALLAR_DISTRIBUTED_ARTIFACT_DIR="$dir" RALLAR_DISTRIBUTED_MANIFEST_PATH="$dir/input.json"',
        'export RALLAR_BLACK_BOX_APPLICATION_ID=' + mixedRtcRoomScope.applicationId +
        ' RALLAR_BLACK_BOX_WORKSPACE_ID=' + mixedRtcRoomScope.workspaceId,
        'export RALLAR_DISTRIBUTED_RUN_ID=dist-' + runId + ' RALLAR_DISTRIBUTED_CONTROL_RUN_ID=' + runId +
        ' RALLAR_BLACK_BOX_ROOM_ID=' + runId,
        'exec timeout 360 bash scripts/hosted-rallar/controller/14-run-distributed-recipe.sh > "$dir/log" 2>&1'
    ].join('\n');
    const args = [
        '-o',
        'BatchMode=yes',
        '-o',
        'StrictHostKeyChecking=yes',
        '-o',
        'ConnectTimeout=12',
        '-i',
        process.env.HOME + '/.ssh/hetzner',
        '--',
        config.user + '@' + config.host,
        command
    ];
    return new Promise((resolve) => {
        const ssh = execFile('ssh', args, {
            signal,
            timeout: 380000,
            env: { PATH: process.env.PATH, HOME: process.env.HOME }
        }, (error) => resolve(!error));
        ssh.stdin?.on('error', () => resolve(false));
        ssh.stdin?.end(manifest);
    });
}
