import { agentsPerBrowser } from '../../../apps/rallar-black-box/scripts/postgres-observation/read-local-fleet-storage.ts';
import { createAuthenticationEntry } from '../../../apps/rallar-black-box/src/hetzner/create-authentication-entry.ts';
import {
    FULL_COHORT_AGENT_COUNT,
    FULL_COHORT_WAVES
} from '../../../apps/rallar-black-box/src/hetzner/full-cohort-waves.ts';
import { computeDistributedRunTerminalTimeoutSeconds } from '../../../packages/shared-test/rallar-bb-test/distributed-recipe-targeting/compute-distributed-run-terminal-timeout-seconds.ts';
import { decodeDistributedRunManifest } from '../../../packages/shared-test/rallar-bb-test/distributed-run-validation.ts';
import type { RallarBlackBoxDistributedRunManifest } from '../../../packages/shared-test/rallar-bb-test/distributed-run.ts';
import type { RallarBlackBoxTestCommand } from '../../../packages/shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

export interface SignalingExperiment {
    readonly manifestPath: string;
    readonly manifest: RallarBlackBoxDistributedRunManifest;
    readonly replicaByWorker: readonly number[];
}

export interface CreateSignalingExperimentInput {
    readonly schedule: string;
    readonly variant: string;
    readonly injectClosingFailure?: boolean;
    /** The full cohort, that of the recorded baseline, unless a smaller one is asked for. */
    readonly agentCount?: number;
}

export function createSignalingExperiment(input: CreateSignalingExperimentInput): SignalingExperiment {
    const { schedule, variant, injectClosingFailure = false, agentCount = FULL_COHORT_AGENT_COUNT } = input;
    const waveSizes = toWaveSizes(agentCount);
    const target = ['skewed-a', 'skewed-b', 'skewed-c'].indexOf(variant);
    if (target < 0 && variant !== 'coordinated' && variant !== 'immediate') {
        throw new Error('Unknown signaling experiment variant');
    }
    const { manifestPath, manifest } = toWorkload({
        schedule,
        coordinated: variant !== 'immediate',
        injectClosingFailure,
        waveSizes
    });
    // Rotate the same three heavy workers in each five-worker wave, preserving agent roles.
    const rotation = target < 0 ? [0, 1, 2] : [0, 1, 0, 2, 0].map((offset) => (target + offset) % 3);
    const replicaByWorker = Array.from(
        { length: agentCount / agentsPerBrowser },
        (_, index) => rotation[index % rotation.length]
    );
    return { manifestPath, manifest, replicaByWorker };
}

/** As many equal waves of whole browsers as the full cohort has, or fewer; each of the three API processes gets one browser at least. */
function toWaveSizes(agentCount: number): readonly number[] {
    const browsers = agentCount / agentsPerBrowser;
    const waves = Math.min(FULL_COHORT_WAVES.length, browsers);
    if (!Number.isInteger(browsers) || browsers < 3 || browsers % waves !== 0 || agentCount > FULL_COHORT_AGENT_COUNT) {
        throw new Error('A signaling experiment takes 9, 12, 15, 30, 45, 60 or 75 agents');
    }
    return Array.from({ length: waves }, () => agentCount / waves);
}

interface WorkloadInput {
    readonly schedule: string;
    readonly coordinated: boolean;
    readonly injectClosingFailure: boolean;
    readonly waveSizes: readonly number[];
}

function toWorkload({ schedule, coordinated, injectClosingFailure, waveSizes }: WorkloadInput) {
    const login = schedule === 'synchronized' ? 'synchronized' : 'staggered';
    const { filePath: manifestPath, manifest } = createAuthenticationEntry(login, 'convergence', waveSizes);
    const recipes = manifest.recipes.map((entry) => {
        if (!entry.recipe) {
            throw new Error('Expected an inline convergence recipe');
        }
        const commands = toScheduledCommands(entry.recipe.commands, schedule);
        const teardown = commands.pop();
        if (teardown?.kind !== 'barrier' || !teardown.runOnFailure) {
            throw new Error('Expected a coordinated convergence recipe');
        }
        if (injectClosingFailure) {
            // Force failure only after every real closing control passed.
            commands.push({
                kind: 'assert',
                commandId: 'injected-closing-failure',
                operator: 'exists',
                source: 'resultCache.intentionally-absent'
            });
        }
        if (coordinated) {
            commands.push(teardown);
        }
        return { ...entry, recipe: { ...entry.recipe, commands } };
    });
    const recommendedTerminalTimeoutSeconds = computeDistributedRunTerminalTimeoutSeconds({
        recipes: recipes.map((entry) => entry.recipe),
        ackTimeoutMs: manifest.ackTimeoutMs,
        barrier: manifest.barrier
    });
    const workload = decodeDistributedRunManifest({
        ...manifest,
        recipes,
        metadata: { ...manifest.metadata, recommendedTerminalTimeoutSeconds }
    }).right;
    if (!workload) {
        throw new Error('Invalid signaling recipe');
    }
    return { manifestPath, manifest: workload };
}

function toScheduledCommands(
    authored: readonly RallarBlackBoxTestCommand[],
    schedule: string
): RallarBlackBoxTestCommand[] {
    const commands = [...authored];
    if (schedule === 'synchronized' || schedule === 'concurrent') {
        return commands;
    }
    // #1194. Historical sockets were about 45 s older. Move closing another 9 s to sample a different heartbeat phase.
    const extraObservationMs = schedule === 'aged-waves' ? 45000 : schedule === 'shifted-waves' ? 54000 : 0;
    if (extraObservationMs > 0) {
        const index = commands.findIndex((command) => command.commandId === 'observe-send-failures');
        const observation = commands[index];
        if (observation?.kind !== 'wait' || observation.timeoutMs === undefined) {
            throw new Error('Missing live observation interval');
        }
        commands[index] = { ...observation, timeoutMs: observation.timeoutMs + extraObservationMs };
    }
    // Repeat the login wave offsets after authentication, before any RTC lifecycle events can occur.
    const delay = commands.find((command) => command.commandId === 'before-login');
    const release = commands.findIndex((command) => command.commandId === 'authenticated');
    if (delay?.kind !== 'wait' || commands[release]?.kind !== 'barrier') {
        throw new Error('Expected a login wave delay and authentication barrier');
    }
    commands.splice(release + 1, 0, {
        ...delay,
        commandId: 'before-membership',
        match: { kind: 'diagnostic', topic: 'rallar.browser.rtc.lifecycle' }
    });
    return commands;
}
