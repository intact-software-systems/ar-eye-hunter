import { execFileSync } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { LinkNetwork } from './link-network.ts';

export interface KernelLink {
    readonly network: LinkNetwork;
    /** A browser for each page, started inside the page's own network namespace. */
    readonly executablePaths: readonly [string, string];
}

/**
 * Two network namespaces joined by one cable, with no code of ours on the way: the kernel drops packets as they come in,
 * at random for loss and all of them for a stall. This kernel has no `netem`, so it adds no delay.
 */
export function openKernelLink(lane: number, chromiumPath: string, directory: string): KernelLink {
    const names = [0, 1].map((page) => `still${lane}p${page}`);
    const run = (...command: string[]) => execFileSync(command[0]!, command.slice(1), { stdio: 'pipe' });
    const inside = (name: string, ...command: string[]) => run('ip', 'netns', 'exec', name, ...command);
    names.forEach((name) => run('ip', 'netns', 'add', name));
    run('ip', 'link', 'add', 'cable', 'netns', names[0]!, 'type', 'veth', 'peer', 'name', 'cable', 'netns', names[1]!);
    names.forEach((name, page) => {
        run('ip', '-n', name, 'addr', 'add', `10.${100 + lane}.0.${page + 1}/24`, 'dev', 'cable');
        run('ip', '-n', name, 'link', 'set', 'cable', 'up');
        run('ip', '-n', name, 'link', 'set', 'lo', 'up');
        run('ip', '-n', name, 'route', 'add', 'default', 'dev', 'cable');
    });
    const executablePaths = names.map((name) => {
        const path = join(directory, `${name}.sh`);
        writeFileSync(path, `#!/bin/sh\nexec ip netns exec ${name} ${chromiumPath} "$@"\n`);
        chmodSync(path, 0o755);
        return path;
    });
    return {
        executablePaths: [executablePaths[0]!, executablePaths[1]!],
        network: {
            toOtherPage: async (_, sdp) => sdp,
            apply: (change) =>
                names.forEach((name) => {
                    inside(name, 'iptables', '-F', 'INPUT');
                    if (change.kind === 'stall') {
                        inside(name, 'iptables', '-A', 'INPUT', '-p', 'udp', '-j', 'DROP');
                    }
                    else if (change.impairment.datagram.lossRatio > 0) {
                        const probability = String(change.impairment.datagram.lossRatio);
                        inside(
                            name,
                            'iptables',
                            '-A',
                            'INPUT',
                            '-p',
                            'udp',
                            '-m',
                            'statistic',
                            '--mode',
                            'random',
                            '--probability',
                            probability,
                            '-j',
                            'DROP'
                        );
                    }
                }),
            packets: [],
            close: async () => names.forEach((name) => run('ip', 'netns', 'del', name))
        }
    };
}
