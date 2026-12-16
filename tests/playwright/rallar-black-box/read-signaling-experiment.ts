import { readFile } from 'node:fs/promises';
import { computeDistributedRunTerminalTimeoutSeconds } from '../../../packages/shared-test/rallar-bb-test/distributed-recipe-targeting/compute-distributed-run-terminal-timeout-seconds.ts';
import { decodeDistributedRunManifest } from '../../../packages/shared-test/rallar-bb-test/distributed-run-validation.ts';

export const manifestPath =
    'apps/rallar-black-box/manifests/hetzner/diagnostic/rtc-convergence-staggered-75-agent.json';

async function selectWorkload(schedule: string, coordinated: boolean, injectClosingFailure: boolean) {
    const source = await readFile(manifestPath, 'utf8');
    const decoded = decodeDistributedRunManifest(JSON.parse(source)).right;
    if (!decoded) {
        throw new Error('Invalid staggered convergence manifest');
    }
    // Repeat the authored login wave offsets after the common authentication barrier.
    // Use an absence wait on a signal that cannot be produced before this agent joins.
    const recipes = decoded.recipes.map((entry) => {
        if (!entry.recipe) {
            throw new Error('Expected an inline convergence recipe');
        }
        const commands = [...entry.recipe.commands];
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
                command.commandId === 'authenticated' && schedule === 'waves'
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
        ackTimeoutMs: decoded.ackTimeoutMs,
        barrier: decoded.barrier
    });
    const workload = decodeDistributedRunManifest({
        ...decoded,
        recipes,
        metadata: { ...decoded.metadata, recommendedTerminalTimeoutSeconds }
    }).right;
    if (!workload) {
        throw new Error('Invalid membership-wave recipe');
    }
    return workload;
}

export async function readSignalingExperiment(schedule: string, variant: string, injectClosingFailure = false) {
    if (!['coordinated', 'skewed', 'immediate'].includes(variant)) {
        throw new Error('Unknown signaling experiment variant');
    }
    const manifest = await selectWorkload(schedule, variant !== 'immediate', injectClosingFailure);
    // Three contexts per worker. Keep all replicas active, including in each five-worker wave.
    const rotation = variant === 'skewed' ? [0, 1, 0, 2, 0] : [0, 1, 2];
    const replicaByWorker = Array.from({ length: 25 }, (_, index) => rotation[index % rotation.length]);
    return { manifest, replicaByWorker };
}
