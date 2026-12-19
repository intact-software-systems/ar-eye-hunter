import { createAuthenticationEntry } from '../../../apps/rallar-black-box/src/hetzner/create-authentication-entry.ts';
import { computeDistributedRunTerminalTimeoutSeconds } from '../../../packages/shared-test/rallar-bb-test/distributed-recipe-targeting/compute-distributed-run-terminal-timeout-seconds.ts';
import { decodeDistributedRunManifest } from '../../../packages/shared-test/rallar-bb-test/distributed-run-validation.ts';
import type { RallarBlackBoxDistributedRunManifest } from '../../../packages/shared-test/rallar-bb-test/distributed-run.ts';
import type { RallarBlackBoxTestCommand } from '../../../packages/shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

export interface SignalingExperiment {
    readonly manifestPath: string;
    readonly manifest: RallarBlackBoxDistributedRunManifest;
    readonly replicaByWorker: readonly number[];
}

export function createSignalingExperiment(
    schedule: string,
    variant: string,
    injectClosingFailure = false
): SignalingExperiment {
    const target = ['skewed-a', 'skewed-b', 'skewed-c'].indexOf(variant);
    if (target < 0 && variant !== 'coordinated' && variant !== 'immediate') {
        throw new Error('Unknown signaling experiment variant');
    }
    const { manifestPath, manifest } = toWorkload(schedule, variant !== 'immediate', injectClosingFailure);
    // Rotate the same three heavy workers in each five-worker wave, preserving agent roles.
    const rotation = target < 0 ? [0, 1, 2] : [0, 1, 0, 2, 0].map((offset) => (target + offset) % 3);
    const replicaByWorker = Array.from({ length: 25 }, (_, index) => rotation[index % rotation.length]);
    return { manifestPath, manifest, replicaByWorker };
}

function toWorkload(schedule: string, coordinated: boolean, injectClosingFailure: boolean) {
    const login = schedule === 'synchronized' ? 'synchronized' : 'staggered';
    const { filePath: manifestPath, manifest } = createAuthenticationEntry(login, 'convergence');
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
