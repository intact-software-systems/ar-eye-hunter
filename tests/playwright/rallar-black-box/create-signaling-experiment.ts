import { createAuthenticationEntry } from '../../../apps/rallar-black-box/src/hetzner/create-authentication-entry.ts';
import { computeDistributedRunTerminalTimeoutSeconds } from '../../../packages/shared-test/rallar-bb-test/distributed-recipe-targeting/compute-distributed-run-terminal-timeout-seconds.ts';
import { decodeDistributedRunManifest } from '../../../packages/shared-test/rallar-bb-test/distributed-run-validation.ts';
import type { RallarBlackBoxDistributedRunManifest } from '../../../packages/shared-test/rallar-bb-test/distributed-run.ts';

export interface SignalingExperiment {
    readonly manifestPath: string;
    readonly manifest: RallarBlackBoxDistributedRunManifest;
    readonly replicaByWorker: readonly number[];
}

const { filePath: manifestPath, manifest: authored } = createAuthenticationEntry('staggered-convergence');

function selectWorkload(schedule: string, coordinated: boolean, injectClosingFailure: boolean) {
    // #1194. Historical sockets were about 45 s older. Move closing another 9 s to sample a different heartbeat phase.
    const extraObservationMs = schedule === 'aged-waves' ? 45000 : schedule === 'shifted-waves' ? 54000 : 0;
    // Repeat the authored login wave offsets after the common authentication barrier.
    // Use an absence wait on a signal that cannot be produced before this agent joins.
    const recipes = authored.recipes.map((entry) => {
        if (!entry.recipe) {
            throw new Error('Expected an inline convergence recipe');
        }
        const commands = [...entry.recipe.commands];
        if (extraObservationMs > 0) {
            const index = commands.findIndex((command) => command.commandId === 'observe-send-failures');
            const observation = commands[index];
            if (observation?.kind !== 'wait' || observation.timeoutMs === undefined) {
                throw new Error('Missing live observation interval');
            }
            commands[index] = { ...observation, timeoutMs: observation.timeoutMs + extraObservationMs };
        }
        const teardown = commands.pop();
        if (teardown?.kind !== 'barrier' || !teardown.runOnFailure) {
            throw new Error('Expected a coordinated convergence recipe');
        }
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
            match: { kind: 'diagnostic', topic: 'rallar.browser.rtc.lifecycle' } as const
        };
        const workload = schedule === 'authored'
            ? commands
            : commands.flatMap((command) =>
                command.commandId === 'authenticated' && (schedule === 'waves' || extraObservationMs > 0)
                    ? [command, membership]
                    : command.commandId === 'convergence-ensure-member'
                    ? [command, membersReady]
                    : [command]
            );
        if (injectClosingFailure) {
            // Keep every real assertion. Force fail-fast here only if the full closing control passed.
            workload.push({
                kind: 'assert',
                commandId: 'injected-closing-failure',
                operator: 'exists',
                source: 'resultCache.intentionally-absent'
            });
        }
        if (coordinated) {
            workload.push(teardown);
        }
        return { ...entry, recipe: { ...entry.recipe, commands: workload } };
    });
    const recommendedTerminalTimeoutSeconds = computeDistributedRunTerminalTimeoutSeconds({
        recipes: recipes.map((entry) => entry.recipe),
        ackTimeoutMs: authored.ackTimeoutMs,
        barrier: authored.barrier
    });
    const workload = decodeDistributedRunManifest({
        ...authored,
        recipes,
        metadata: { ...authored.metadata, recommendedTerminalTimeoutSeconds }
    }).right;
    if (!workload) {
        throw new Error('Invalid membership-wave recipe');
    }
    return workload;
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
    const manifest = selectWorkload(schedule, variant !== 'immediate', injectClosingFailure);
    // Rotate the same three heavy workers in each five-worker wave, preserving agent roles.
    const rotation = target < 0 ? [0, 1, 2] : [0, 1, 0, 2, 0].map((offset) => (target + offset) % 3);
    const replicaByWorker = Array.from({ length: 25 }, (_, index) => rotation[index % rotation.length]);
    return { manifestPath, manifest, replicaByWorker };
}
