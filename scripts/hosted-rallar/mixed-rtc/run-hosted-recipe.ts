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
import { TryWithPolicy } from '../../../packages/shared/resilience/try-with-policy.ts';

import { readSelectedPairs, type MixedRtcAgent } from './join-mixed-rtc-agent.ts';
import { readFleetEvents } from './read-fleet-events.ts';
import type { MixedRtcRunStage } from './start-mixed-rtc-fleet.ts';

export interface HostedRecipeConfig {
    readonly roster: MixedRoster;
    readonly runId: string;
    readonly directory: string;
    readonly readToken: string;
    readonly host: string;
    readonly user: string;
    readonly signal: AbortSignal;
}

class WaitingForFleet extends Error {}

export async function runHostedRecipe(
    config: HostedRecipeConfig,
    agents: readonly MixedRtcAgent[]
): Promise<MixedRtcRunStage> {
    const deadline = config.roster.cloudflare.length === 15 ? 240000 : 165000;
    const policy = TryWithPolicy.defaults().maxAttempts(180).maxElapsedMsecs(deadline).maxRetryIntervalMsecs(1500)
        .retryIf((error) => error instanceof WaitingForFleet && !config.signal.aborted);
    const ready = await policy.run(() => readFleetReadiness(config));
    if (!ready) {
        return 'readiness';
    }
    let stage: MixedRtcRunStage = 'controller';
    try {
        const success = await startController(config);
        stage = 'evidence';
        const readings = await Promise.allSettled(agents.map((agent) => readSelectedPairs(agent, config.runId)));
        const samples = readings.flatMap((result) => result.status === 'fulfilled' ? result.value : []);
        const receipts = await collectReceipts(config, samples);
        await writeFile(join(config.directory, 'receipts.json'), JSON.stringify(receipts), { flag: 'wx' });
        if (!success) {
            return 'controller';
        }
        if (!receipts.passed) {
            return 'delivery';
        }
        stage = 'ice';
        const measured = receipts.observations.some((sample) =>
            sample.route !== 'unknown' && sample.iceRttMs !== undefined
        );
        return measured ? 'complete' : 'ice';
    }
    catch {
        return stage;
    }
}

interface FleetReceipts extends FleetReport {
    readonly routes: readonly IceRouteSummary[];
    readonly observations: readonly MixedRtcObservation[];
}

async function collectReceipts(
    config: HostedRecipeConfig,
    samples: JsonValue[]
): Promise<MixedRtcReceipts | FleetReceipts> {
    const { roster, runId } = config;
    const pair = roster.github.length + roster.cloudflare.length === 2;
    const observations = pair ? [] : samples.flatMap((sample) => decodeObservation(runId, sample, roster));
    const routes = computeIceSummary(observations);
    if (!pair) {
        await writeFile(join(config.directory, 'ice.json'), JSON.stringify({ routes, observations }), { flag: 'wx' });
    }
    const results = await readControl(config, '/results.jsonl');
    if (!results.ok) {
        throw new Error('Missing recorded results');
    }
    const rows: JsonValue[] = (await results.text()).split(/\r?\n/).filter((line) => line.trim()).map((line) =>
        JSON.parse(line)
    );
    if (pair) {
        return computeMixedRtcReceipts(runId, rows, samples);
    }
    const response = await readControl(config, '/events.jsonl');
    const events = await readFleetEvents(response, runId);
    const report = computeFleetReceipts({ runId, roster, rows, events });
    return { ...report, observations, routes };
}

export function computeMixedRosterState(
    runId: string,
    snapshot: JsonComparisonObject,
    roster: MixedRoster
): 'ready' | 'waiting' | 'invalid' {
    if (!snapshot || snapshot.runId !== runId || !Array.isArray(snapshot.agents)) {
        return 'invalid';
    }
    const expected = new Map<string, string>();
    for (const id of roster.github) {
        expected.set(id, 'github-actions');
    }
    for (const id of roster.cloudflare) {
        expected.set(id, 'cloudflare');
    }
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
    if (response.status === 404) {
        throw new WaitingForFleet();
    }
    if (!response.ok) {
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
