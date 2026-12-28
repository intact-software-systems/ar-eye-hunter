import type { Profiler } from 'node:inspector';

import type { SimulatedProcessorTask } from '../room-bench/simulated-processor.ts';

export interface RelayWorkProfile {
    readonly profile: Profiler.Profile;
    readonly tasks: readonly SimulatedProcessorTask[];
    /** The module of each line of the page's script. */
    readonly modules: readonly string[];
    readonly pageFilename: string;
    /** What to add to a task's machine time to get the profile's. */
    readonly profileAheadMs: number;
}

/** The module that each line of an esbuild bundle comes from, by the comment esbuild writes before a module. */
export function toBundleModules(bundle: string): readonly string[] {
    let current = 'bundle';
    return bundle.split('\n').map((line) => {
        current = /^\s*\/\/ (\S+\.(?:ts|tsx|js|mjs|cjs))$/.exec(line)?.[1] ?? current;
        return current;
    });
}

/**
 * How many samples of the profile fell within the page's own tasks, by module and function. A sample goes to the
 * innermost function of the page on its stack, so what the machine does for it, such as parsing, counts for it too. What
 * runs outside the page's script, as the simulated WebCrypto does, goes under its own file.
 */
export function computeRelayWorkSamples(input: RelayWorkProfile): ReadonlyMap<string, number> {
    const { profile, tasks, profileAheadMs } = input;
    const placeByNode = toPlaces(input);
    const counts = new Map<string, number>();
    let task = 0;
    let atMs = profile.startTime / 1_000 - profileAheadMs;
    profile.samples?.forEach((node, index) => {
        atMs += profile.timeDeltas![index]! / 1_000;
        while (task < tasks.length && tasks[task]!.machineStartedAtMs + tasks[task]!.tookMs < atMs) {
            task += 1;
        }
        if (task < tasks.length && tasks[task]!.machineStartedAtMs <= atMs) {
            const place = placeByNode.get(node)!;
            counts.set(place, (counts.get(place) ?? 0) + 1);
        }
    });
    return counts;
}

function toPlaces({ profile, modules, pageFilename }: RelayWorkProfile): ReadonlyMap<number, string> {
    const placeByNode = new Map<number, string>();
    const nodeById = new Map(profile.nodes.map((node) => [node.id, node]));
    const pending = [{ id: profile.nodes[0]!.id, outer: '(machine)' }];
    while (pending.length > 0) {
        const { id, outer } = pending.pop()!;
        const { callFrame: { url, lineNumber, functionName }, children } = nodeById.get(id)!;
        const place = url === pageFilename
            ? `${modules[lineNumber]} ${functionName}`
            : url.endsWith('/simulated-crypto.ts')
            ? 'simulated-crypto.ts'
            : functionName === '(garbage collector)'
            ? functionName
            : outer;
        placeByNode.set(id, place);
        children?.forEach((child) => pending.push({ id: child, outer: place }));
    }
    return placeByNode;
}
