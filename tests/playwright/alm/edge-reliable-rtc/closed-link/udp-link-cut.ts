import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import type { EdgeTrialLinkPorts } from '../edge-trial-contract.ts';

const runCommand = promisify(execFile);

/** Drops every packet between two pages' ports, so the link dies and neither page is told. Needs root and iptables. */
export class UdpLinkCut {
    private readonly rules: readonly (readonly string[])[];

    constructor({ localPort, remotePort }: EdgeTrialLinkPorts) {
        this.rules = [[localPort, remotePort], [remotePort, localPort]].map((
            [from, to]
        ) => ['INPUT', '-p', 'udp', '--sport', String(from), '--dport', String(to), '-j', 'DROP']);
    }

    async start(): Promise<void> {
        await Promise.all(this.rules.map((rule) => runCommand('iptables', ['--wait', '-I', ...rule])));
    }

    async stop(): Promise<void> {
        await Promise.all(this.rules.map((rule) => runCommand('iptables', ['--wait', '-D', ...rule])));
    }
}
